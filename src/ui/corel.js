// Corel tab: a CorelDRAW X7-style dieline editor.
// Menu bar, property bar, toolbox, rulers + guidelines, colour palette, dockers and status bar, with Corel's shortcuts.
// Files: PDF (Corel "Publish to PDF"), SVG, DXF in; SVG / DXF out; "Fold in 3D" sends the dieline to the 3D Fold tab.
import { pdfToDielineSVG } from '../svg/parse-pdf.js';
import { download, safeName } from '../export/download.js';
import {
  LINE_TYPES, LINE_ORDER, DIM_COLOR, uid, r3, isDim, bboxOf, hitShape, shapeLen, toD, segAt, segCount, bez, flatten,
  translateShape, scaleShape, rotateShape, mapShape, normalize, cleanNodes, rectNodes, ellipseNodes, polygonNodes,
  rdp, smoothNodes, filletShape, splitSegment, deleteNode, breakAtNode, joinNodes, segToLine, segToCurve, setNodeType,
  moveHandle, moveNode, reverseNodes, knifeShape, virtualSegmentDelete, alignDelta, distributeDeltas, dimGeom, dimSVG,
  importSVG, importDXF, buildDXF, buildSVG, segDist, isText, isPath, textCorners, textSVG, segPolys,
} from '../corel/core.js';
import { weld, trim, intersect, contour, erase, joinCurves } from '../corel/shaping.js';
import { saveDoc, listDocs, getDoc, deleteDoc } from '../corel/store.js';
import { createPreview } from '../corel/preview3d.js';
import { exclude, divide, simplifyOverlaps, reduceNodes, buildRegions, regionAt, mergeRegions, punchRegions } from '../corel/pathfinder.js';
import { traceImage, readDpi } from '../corel/trace.js';
import { buildEPS, buildHPGL, parseHPGL, DEFAULT_PENS } from '../corel/output.js';

const STORE_KEY = 'foldlab.corel.v2';
const QUICK_START = `<ol><li><b>Bring in a dieline:</b> in CorelDRAW X7 use File → Publish to PDF, then here File → Import (Ctrl+I).</li><li><b>Ungroup</b> it (Ctrl+U), then set lines to Cut / Crease / Perf / Bleed with the C / C / P / B buttons at the top of the palette.</li>
<li><b>Edit</b> with the Pick tool (Space), Shape tool (F10), Knife, Virtual segment delete and the Eraser.</li><li><b>Check the box</b> in the Live 3D preview at the top right, or press Fold in 3D.</li>
<li><b>Save</b> (Ctrl+S) and send it out: Export SVG / DXF, or File → Publish to PDF.</li></ol>`;
const WHATS_NEW = `<ul><li><b>New:</b> Bitmaps → Outline Trace / Centerline Trace — turn a scan or photo (PNG/JPG) of a dieline into editable lines. Colours become Cut / Crease / Perf / Bleed.</li>
<li><b>New:</b> Shape Builder tool — click or drag across the areas between lines (panels, windows) to make a closed shape; Alt+drag to punch that area out.</li>
<li><b>New:</b> Object → Shaping: Simplify, Exclude, Divide; Object → Reduce Nodes.</li>
<li><b>New:</b> File → Export For: EPS (spot colours CutContour / Crease), AI (PDF-compatible) and PLT for sample-cutting tables and plotters (creases first, inside cuts first, shortest travel).</li>
<li>CorelDRAW X7 menus: File, Edit, View, Layout, Object, Effects, Bitmaps, Text, Table, Tools, Window, Help — with submenus and the same shortcuts.</li>
<li>Publish to PDF and Print at true page size.</li><li>View modes: Simple Wireframe, Wireframe, Draft, Normal, Enhanced; Full-screen Preview (F9).</li>
<li>Copy Properties From, Clone, Repeat (Ctrl+R), Undo Manager, Reverse Order, Front/Back Minus, Create Boundary, Convert Outline to Object (Ctrl+Shift+Q).</li>
<li>Object Properties (Alt+Enter), Options (Ctrl+J), Document Properties, Text Statistics, Find and Replace, Change Case.</li>
<li>Show or hide toolbars, dockers and the palette from the Window menu.</li></ul>`;
const DOCK_KEY = 'foldlab.corel.docks';
const PREF_KEY = 'foldlab.corel.prefs';
const ALIGN = '#ec4899';
const PALETTE = ['#000000', '#FFFFFF', '#808080', '#C0C0C0', '#E3000F', '#FF00FF', '#FFED00', '#00A651', '#00FFFF', '#0057B8', '#FF7F00', '#F49AC1', '#7B2D8E', '#8B5A2B', '#1F2A44', '#C9A227'];
const PENS = [[0, 'Hairline'], [0.1, '0.1 mm'], [0.2, '0.2 mm'], [0.25, '0.25 mm'], [0.3, '0.3 mm'], [0.5, '0.5 mm'], [0.75, '0.75 mm'], [1, '1 mm'], [1.5, '1.5 mm'], [2, '2 mm'], [3, '3 mm']];
const FONTS = ['Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Times New Roman', 'Georgia', 'Courier New', 'Impact'];
const ACCENT = '#c8f43c';
const GUIDE = '#3b82f6';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 2) => (Number.isFinite(v) ? String(Math.round(v * 10 ** d) / 10 ** d) : '');
const PAGES = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6], '13x19': [330.2, 482.6] };

const I = d => `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  pick: I('<path d="M5 3v13l3.5-3.5L11 18l2-1-2.5-5.5H15z" fill="currentColor" stroke="none"/>'),
  shape: I('<path d="M4 15C8 3 12 17 16 5"/><rect x="2.5" y="13.5" width="3" height="3" fill="currentColor"/><rect x="14.5" y="3.5" width="3" height="3" fill="currentColor"/>'),
  knife: I('<path d="M4 16 14 6l2 2L6 18z"/><path d="M14 6l2-2"/>'),
  vsd: I('<path d="M2 10h16"/><path d="M8 6l4 8M12 6l-4 8" stroke-width="1.8"/>'),
  eraser: I('<path d="M5 13l6-6 5 5-6 6H6z"/><path d="M8 10l5 5"/>'),
  builder: I('<rect x="3" y="3" width="9" height="9"/><circle cx="12" cy="12" r="5"/><path d="M8.5 12h2.5v-2.5" fill="currentColor" fill-opacity=".5"/>'),
  zoom: I('<circle cx="9" cy="9" r="5"/><path d="M13 13l4 4M7 9h4M9 7v4"/>'),
  hand: I('<path d="M7 11V5.5a1 1 0 0 1 2 0V10m0-5V4a1 1 0 0 1 2 0v6m0-5a1 1 0 0 1 2 0v5m0-3a1 1 0 0 1 2 0v5c0 3-2 5-5 5s-4-1-5-3l-2-3a1 1 0 0 1 2-1l1 1"/>'),
  freehand: I('<path d="M3 14c3-8 6 4 9-4s4-2 5 0"/>'),
  line2: I('<path d="M4 16 16 4"/><circle cx="4" cy="16" r="1.6" fill="currentColor"/><circle cx="16" cy="4" r="1.6" fill="currentColor"/>'),
  bezier: I('<path d="M4 16C4 7 16 13 16 4"/><path d="M4 16V9M16 4v6" stroke-dasharray="1.5 1.5"/>'),
  dim: I('<path d="M3 5v10M17 5v10M3 10h14"/><path d="M5 8l-2 2 2 2M15 8l2 2-2 2"/>'),
  rect: I('<rect x="3.5" y="5" width="13" height="10"/>'),
  ellipse: I('<ellipse cx="10" cy="10" rx="7" ry="5"/>'),
  polygon: I('<path d="M10 3l7 5-2.6 8H5.6L3 8z"/>'),
  text: I('<path d="M4.5 5V3.5h11V5M10 3.5v13M7.5 16.5h5"/>'),
  new: I('<path d="M5 2.5h7l3 3v12H5z"/><path d="M12 2.5v3h3"/>'),
  open: I('<path d="M2.5 15.5V4.5h5L9 6h6.5v2.5"/><path d="M2.5 15.5 5 8.5h12.5l-2.5 7z"/>'),
  save: I('<path d="M3.5 3.5h11l2 2v11h-13z"/><path d="M6 3.5v4h7v-4M6 16.5v-5h8v5"/>'),
  importI: I('<path d="M10 3v9M6.5 8.5 10 12l3.5-3.5"/><path d="M3.5 13v3.5h13V13"/>'),
  exportI: I('<path d="M10 12V3M6.5 6.5 10 3l3.5 3.5"/><path d="M3.5 13v3.5h13V13"/>'),
  undo: I('<path d="M7 5 3.5 8.5 7 12"/><path d="M3.5 8.5H12a4 4 0 0 1 0 8H9"/>'),
  redo: I('<path d="M13 5l3.5 3.5L13 12"/><path d="M16.5 8.5H8a4 4 0 0 0 0 8h3"/>'),
  cube: I('<path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6z"/><path d="M3.5 6 10 9.5 16.5 6M10 9.5v8"/>'),
  pageI: I('<rect x="5" y="2.5" width="10" height="15" fill="currentColor" fill-opacity=".35"/>'),
  magnet: I('<path d="M5.5 3v6.5a4.5 4.5 0 0 0 9 0V3"/><path d="M5.5 5.5h3M11.5 5.5h3"/>'),
  alignI: I('<path d="M10 2v16" stroke-dasharray="2 2"/><rect x="3.5" y="5" width="6.5" height="4"/><rect x="10" y="11" width="6.5" height="4"/>'),
};
const TOOLS = [
  ['pick', 'Pick tool', 'Space'], ['shape', 'Shape tool', 'F10'], '|',
  ['knife', 'Knife tool', ''], ['vsd', 'Virtual segment delete', ''], ['eraser', 'Eraser tool', 'X'], ['builder', 'Shape Builder tool', 'Shift+M'], '|',
  ['zoom', 'Zoom tool', 'Z'], ['hand', 'Pan tool', 'H'], '|',
  ['freehand', 'Freehand tool', 'F5'], ['line2', '2-point line tool', ''], ['bezier', 'Bezier tool', ''], ['dim', 'Dimension tool', ''], '|',
  ['rect', 'Rectangle tool', 'F6'], ['ellipse', 'Ellipse tool', 'F7'], ['polygon', 'Polygon tool', 'Y'], '|',
  ['text', 'Text tool', 'F8'],
];
const TOOL_KEYS = { F8: 'text', F10: 'shape', F5: 'freehand', F6: 'rect', F7: 'ellipse', Y: 'polygon', Z: 'zoom', H: 'hand', X: 'eraser' };
const TOOL_HINTS = {
  pick: 'Click to select · Shift+click add · Ctrl+click inside a group · click again to rotate · right-click while dragging leaves a copy',
  shape: 'Drag nodes and handles · drag a curve to bend it · double-click a line to add a node, a node to delete it',
  knife: 'Drag across lines to cut them (or click two points)',
  vsd: 'Click a line to delete the part between its intersections',
  eraser: 'Drag over lines to erase them',
  builder: 'Click or drag across areas between lines to make a closed shape (current line type) · Alt+drag to punch the area out',
  zoom: 'Click to zoom in · Shift+click or right-click to zoom out · drag a box to zoom to it',
  hand: 'Drag to pan',
  freehand: 'Drag to draw · or click start and click end for a straight line',
  line2: 'Drag to draw a line · Ctrl = 15° steps',
  bezier: 'Click for a corner node, drag for a smooth node · click the first node to close · Enter or double-click to finish',
  dim: 'Click start, click end, then click to place the dimension line',
  rect: 'Drag to draw · Ctrl = square · Shift = from centre',
  ellipse: 'Drag to draw · Ctrl = circle · Shift = from centre',
  polygon: 'Drag to draw · Ctrl = regular · Shift = from centre',
  text: 'Click to type · Enter to finish · click a text to edit it',
};

const NA = (label, key = '') => ({ na: label, key });
const SUB = (label, items) => ({ sub: label, items });
const DOCKS = [['preview', 'Live 3D Preview'], ['file', 'Dieline File'], ['objects', 'Object Manager'], ['transform', 'Transformations'], ['align', 'Align and Distribute'], ['shaping', 'Shaping'],
  ['join', 'Join Curves'], ['contour', 'Contour'], ['fillet', 'Fillet / Scallop / Chamfer'], ['step', 'Step and Repeat'], ['info', 'Dieline Info']];
// Same menus as CorelDRAW X7. Items Fold Lab cannot do are shown greyed out, as CorelDRAW does for unavailable commands.
const MENUS = [
  ['file', 'File', ['new', NA('New from Template…'), 'open', SUB('Open Recent', ['recent']), '-', 'close', 'closeAll', '-', 'save', 'saveAs', NA('Save as Template…'), 'revert', '-',
    'traceImport', NA('Search Content'), 'import', 'exportSvg', SUB('Export For', ['exportSvg', 'exportDxf', 'exportEps', 'exportAi', 'publishPdf', 'exportPlt', 'saveFile']), SUB('Send To', ['fold', 'exportPlt']), '-',
    'publishPdf', NA('Publish Page to ConceptShare…'), '-', 'print', NA('Print Merge'), 'printPreview', NA('Collect For Output…'), '-', 'docProps', '-', 'exit']],
  ['edit', 'Edit', ['undo', 'redo', 'repeat', 'undoManager', '-', 'cut', 'copy', 'paste', NA('Paste Special…'), 'delete', '-', 'duplicate', 'clone', 'copyProps', 'stepRepeat', '-',
    SUB('Select All', ['selAllObjects', 'selAllText', 'selectAllNodes']), SUB('Find and Replace', ['find_cut', 'find_crease', 'find_perf', 'find_bleed', '-', 'findText', 'replaceText'])]],
  ['view', 'View', ['vmSimple', 'vmWire', 'vmDraft', 'vmNormal', 'vmEnhanced', NA('Pixels'), '-', NA('Simulate Overprints'), NA('Rasterize Complex Effects'), NA('Proof Colors'), '-',
    'fullscreen', 'previewSel', NA('Page Sorter View'), NA('View Manager', 'Ctrl+F2'), '-', SUB('Page', ['showPage', 'pageFit', 'switchOrient']), SUB('Grid', ['toggleGrid', NA('Pixel Grid'), NA('Baseline Grid')]),
    'toggleRulers', 'toggleGuides', 'toggleAlign', 'toggleDyn', '-', SUB('Snap To', ['snapGrid', 'snapGuides', 'snapObjects', 'snapPage']),
    SUB('Zoom', ['zoomIn', 'zoomOut', 'zoomSel', 'zoomAll', 'zoomPage', 'zoom100']), '-', 'togglePage', 'toggle3d', 'clearGuides']],
  ['layout', 'Layout', [NA('Insert Page…'), NA('Duplicate Page…'), NA('Rename Page…'), NA('Delete Page…'), NA('Go to Page…'), 'switchOrient', '-', 'pageSetup', NA('Page Background…')]],
  ['object', 'Object', [NA('Insert Barcode…'), NA('Insert QR Code'), NA('Validate Barcode'), '-', NA('Insert New Object…'), NA('Links…'), '-', NA('Symbol'), NA('PowerClip'), '-',
    SUB('Transformations', ['tfPos', 'tfRot', 'tfScale', 'tfSize', NA('Clear Transformations')]),
    SUB('Align and Distribute', ['alignLeft', 'alignRight', 'alignTop', 'alignBottom', 'alignCx', 'alignCy', '-', 'alignPage', '-', 'distCx', 'distGx', 'distCy', 'distGy', '-', 'alignDock']),
    SUB('Order', ['toFront', 'toBack', 'forward', 'backward', '-', 'reverseOrder']), '-', 'combine', 'breakApart', '-',
    SUB('Group', ['group', 'ungroup', 'ungroupAll']), SUB('Lock', ['lockObj', 'unlockAll']),
    SUB('Shaping', ['weld', 'trim', 'intersect', 'simplifyOv', '-', 'frontMinusBack', 'backMinusFront', '-', 'exclude', 'divide', 'createBoundary', '-', 'builderTool', 'shapingDock']), '-',
    'convertCurves', 'convertOutline', 'joinCurvesDock', 'closePath', 'reduceNodes', '-', 'mirrorH', 'mirrorV', '-', NA('Overprint Fill'), NA('Overprint Outline'), NA('Object Hinting'), '-', 'objProps', 'objectManager']],
  ['effects', 'Effects', [NA('Adjust'), NA('Transform'), NA('Correction'), '-', NA('Artistic Media'), NA('Blend'), 'contourDock', NA('Envelope', 'Ctrl+F7'), NA('Extrude'), NA('Bevel'), NA('Lens', 'Alt+F3'), '-',
    NA('Add Perspective…'), 'clearEffect', NA('Copy Effect'), NA('Clone Effect'), '-', 'filletDock', 'bleed3', '-', NA('Rollover')]],
  ['bitmaps', 'Bitmaps', [NA('Convert to Bitmap…'), '-', NA('Auto Adjust'), NA('Image Adjustment Lab…'), NA('Straighten Image…'), '-', NA('Edit Bitmap…'), NA('Crop Bitmap'), NA('Resample…'), NA('Mode'), NA('Inflate Bitmap'), NA('Bitmap Color Mask'), '-',
    NA('Break Link'), NA('Update from Link'), '-', 'quickTrace', 'centerTrace', 'outlineTrace', '-', NA('3D Effects'), NA('Art Strokes'), NA('Blur'), NA('Camera'), NA('Color Transform'),
    NA('Contour'), NA('Creative'), NA('Custom'), NA('Distort'), NA('Noise'), NA('Sharpen'), NA('Texture'), '-', NA('Plug-Ins')]],
  ['text', 'Text', ['textProps', NA('Tabs…'), NA('Columns…'), NA('Bullets…'), NA('Drop Cap…'), NA('Font Playground'), '-', 'editText', NA('Insert Character', 'Ctrl+F11'), NA('Insert Formatting Code'), '-',
    NA('Convert', 'Ctrl+F8'), NA('Show Non-Printing Characters'), '-', NA('Paragraph Text Frame'), '-', NA('Fit Text to Path'), NA('Straighten Text'), NA('Align To Baseline', 'Alt+F12'), NA('Align To Baseline Grid'), '-',
    NA('Use Hyphenation'), NA('Hyphenation Settings…'), NA('Writing Tools'), '-', SUB('Change Case', ['caseUpper', 'caseLower', 'caseTitle']), NA('Make text Web-compatible'), '-', NA('Encode…'), '-', NA('WhatTheFont?!…'), '-', 'textStats', NA('Font List Options…')]],
  ['table', 'Table', [NA('Create New Table…'), NA('Convert Text to Table…'), NA('Convert Table to Text…'), '-', NA('Insert'), NA('Select'), NA('Delete'), NA('Distribute'), '-', NA('Merge Cells'), NA('Split into Rows…'), NA('Split into Columns…'), NA('Unmerge Cells')]],
  ['tools', 'Tools', ['options', NA('Customization…'), 'saveDefaults', '-', NA('Color Management'), '-', NA('Create'), '-', NA('Macros')]],
  ['window', 'Window', ['newWindow', 'refreshWindow', NA('Close Window', 'Ctrl+F4'), NA('Close All'), '-', NA('Cascade'), NA('Tile Horizontally'), NA('Tile Vertically'), NA('Combine Windows'), NA('Dock Window'), '-', NA('Workspace'), '-',
    SUB('Dockers', DOCKS.map(d => 'dock_' + d[0])), SUB('Toolbars', ['tbStd', 'tbProp', 'tbTools', 'tbStatus']), SUB('Color Palettes', ['tbPalette']), '-', 'welcome', 'docEntry']],
  ['help', 'Help', ['shortcuts', '-', 'welcome', NA('Video Tutorials…'), 'hints', 'quickStart', NA('Insights from the Experts…'), '-', 'whatsNew', NA("Highlight What's New"), '-', NA('Updates…'), NA('CorelDRAW.com…'), NA('Corel Support…'), '-',
    NA('About CorelDRAW Membership…'), NA('Account Settings…'), NA('Sign In'), '-', 'about']],
];

const DOCK = `
<details class="cr-d" data-dock="preview" open><summary>Live 3D preview</summary>
  <div class="cr-3d" data-r="p3d"></div>
  <div class="slider"><input type="range" min="0" max="100" value="75" data-r="p3dFold"><div class="val" data-r="p3dVal">75%</div></div>
  <div class="row tight"><button class="btn" data-fold="0">Flat</button><button class="btn" data-fold="50">Half</button><button class="btn" data-fold="100">Closed</button><button class="btn" data-cmd="fold">3D Fold tab →</button></div>
  <div class="hint" data-r="p3dMsg">The box rebuilds after every change. Drag to turn it.</div>
</details>
<details class="cr-d" data-dock="file" open><summary>Dieline file</summary>
  <div class="drop" data-r="drop"><b>Import PDF, SVG or DXF</b><small>CorelDRAW X7: File → Publish to PDF, or File → Export → SVG / DXF. Drop it anywhere on this tab.</small></div>
  <div class="row"><button class="btn" data-cmd="new">New</button><button class="btn" data-cmd="exportSvg">Export SVG</button><button class="btn" data-cmd="exportDxf">Export DXF</button></div>
  <div class="row"><button class="btn" data-cmd="open">Open…</button><button class="btn" data-cmd="save">Save</button><button class="btn" data-cmd="saveAs">Save As…</button></div>
  <div class="msg" data-r="msg"></div>
  <div data-r="colsWrap" hidden><div class="cr-sub">Imported colours / layers</div><div data-r="cols"></div></div>
</details>
<details class="cr-d" data-dock="objects" open><summary>Object Manager</summary>
  <div data-r="layers"></div>
  <div class="row"><button class="btn" data-cmd="newLayer">+ New layer</button><button class="btn" data-cmd="delLayer">Delete layer</button></div>
  <div class="hint">● = active layer (new objects go here) · → moves the selection to that layer.</div>
</details>
<details class="cr-d" data-dock="transform"><summary>Transformations</summary>
  <div class="seg" data-r="tfMode"><button data-tf="pos">Position</button><button data-tf="rot">Rotate</button><button data-tf="scale">Scale</button><button data-tf="size">Size</button></div>
  <div data-r="tfFields"></div>
  <div class="row"><label class="lbl2">Copies <input class="mini" type="number" min="0" step="1" data-k="tf.copies"></label><button class="btn primary" data-cmd="tfApply">Apply</button></div>
</details>
<details class="cr-d" data-dock="align"><summary>Align and Distribute</summary>
  <div class="cr-sub">Align</div>
  <div class="row tight"><button class="btn" data-cmd="alignLeft" title="Left (L)">⇤ Left</button><button class="btn" data-cmd="alignCx" title="Centres vertically (C)">↔ Centre</button><button class="btn" data-cmd="alignRight" title="Right (R)">Right ⇥</button></div>
  <div class="row tight"><button class="btn" data-cmd="alignTop" title="Top (T)">⤒ Top</button><button class="btn" data-cmd="alignCy" title="Centres horizontally (E)">↕ Middle</button><button class="btn" data-cmd="alignBottom" title="Bottom (B)">Bottom ⤓</button></div>
  <label class="field lbl2">Align to <select data-k="alignTo"><option value="last">Last selected object</option><option value="selection">Selection edges</option><option value="page">Page</option></select></label>
  <div class="cr-sub">Distribute</div>
  <div class="row tight"><button class="btn" data-cmd="distCx">Centres ↔</button><button class="btn" data-cmd="distGx">Spacing ↔</button></div>
  <div class="row tight"><button class="btn" data-cmd="distCy">Centres ↕</button><button class="btn" data-cmd="distGy">Spacing ↕</button></div>
</details>
<details class="cr-d" data-dock="shaping"><summary>Shaping</summary>
  <label class="field lbl2"><select data-k="sh.op" class="full"><option value="weld">Weld</option><option value="trim">Trim</option><option value="intersect">Intersect</option></select></label>
  <label class="lbl2"><input type="checkbox" data-k="sh.keepSrc"> Leave original source objects</label><br>
  <label class="lbl2"><input type="checkbox" data-k="sh.keepTgt"> Leave original target object</label>
  <div class="row"><button class="btn primary" data-cmd="shApply">Apply</button></div>
  <div class="hint">Target = the last object you selected. Trim also works on open cut lines.</div>
</details>
<details class="cr-d" data-dock="join"><summary>Join Curves</summary>
  <label class="lbl2">Gap tolerance <input class="mini" type="number" min="0" step="0.05" data-k="joinTol"> mm</label>
  <div class="row"><button class="btn primary" data-cmd="joinCurves">Join selected</button></div>
  <div class="hint">Chains loose cut lines whose ends touch into one outline (needed for Contour).</div>
</details>
<details class="cr-d" data-dock="contour"><summary>Contour (offset / bleed)</summary>
  <div class="seg"><button data-ct="outside">Outside</button><button data-ct="inside">Inside</button></div>
  <div class="grid3"><label>Offset mm<input type="number" step="0.5" data-k="ct.off"></label><label>Steps<input type="number" min="1" step="1" data-k="ct.steps"></label>
  <label>Corners<select data-k="ct.join"><option value="round">Round</option><option value="miter">Mitered</option><option value="square">Bevelled</option></select></label></div>
  <label class="field lbl2">Result line <select data-k="ct.line">${LINE_ORDER.map(t => `<option value="${t}">${LINE_TYPES[t].label}</option>`).join('')}</select></label>
  <div class="row"><button class="btn primary" data-cmd="ctApply">Apply</button><button class="btn" data-cmd="bleed3">3 mm bleed</button></div>
</details>
<details class="cr-d" data-dock="fillet"><summary>Fillet / Scallop / Chamfer</summary>
  <div class="grid3 two"><label>Operation<select data-k="fl.mode"><option value="round">Fillet</option><option value="scallop">Scallop</option><option value="chamfer">Chamfer</option></select></label><label>Radius mm<input type="number" min="0" step="0.5" data-k="fl.r"></label></div>
  <div class="row"><button class="btn primary" data-cmd="flApply">Apply</button></div>
  <div class="hint">Applies to the selected nodes (Shape tool) or to every corner of the selected objects.</div>
</details>
<details class="cr-d" data-dock="step"><summary>Step and Repeat</summary>
  <div class="grid3"><label>Copies<input type="number" min="1" step="1" data-k="sr.n"></label><label>Horizontal mm<input type="number" step="1" data-k="sr.dx"></label><label>Vertical mm<input type="number" step="1" data-k="sr.dy"></label></div>
  <label class="field lbl2">Mode <select data-k="sr.mode"><option value="offset">Offset</option><option value="spacing">Spacing between objects</option></select></label>
  <div class="row"><button class="btn primary" data-cmd="srApply">Apply</button></div>
</details>
<details class="cr-d" data-dock="info" open><summary>Dieline info</summary><div class="mk-info" data-r="stats"></div></details>`;

const TEMPLATE = `
<div class="cr-menubar">${MENUS.map(([id, label]) => `<button class="cr-mb" data-menu="${id}">${label}</button>`).join('')}
  <span class="cr-mb-sp"></span><span class="cr-fname" data-r="fname"></span>
</div>
<div class="cr-std">${['new', 'open', 'save', '|', 'import:importI', 'exportSvg:exportI', '|', 'undo', 'redo', '|'].map(x => (x === '|' ? '<i class="cr-ssep"></i>' : `<button class="cr-sbtn" data-cmd="${x.split(':')[0]}">${ICONS[x.split(':')[1] || x]}</button>`)).join('')}
  <select class="cr-zoomsel" data-r="zoomsel" title="Zoom level"><option value="">Zoom</option>${[25, 50, 75, 100, 200, 400, 800].map(z => `<option value="${z}">${z}%</option>`).join('')}<option value="page">To page</option><option value="all">To fit</option></select>
  <button class="cr-sbtn wide" data-cmd="snapMenu">${ICONS.magnet}<span>Snap To ▾</span></button>
  <button class="cr-sbtn" data-cmd="toggleAlign">${ICONS.alignI}</button><button class="cr-sbtn" data-cmd="togglePage">${ICONS.pageI}</button><i class="cr-ssep"></i>
  <button class="cr-sbtn wide" data-cmd="toggle3d">${ICONS.cube}<span>3D preview</span></button>
  <button class="cr-sbtn wide primary" data-cmd="fold"><span>Fold in 3D →</span></button>
</div>
<div class="cr-prop" data-r="prop"></div>
<div class="cr-body">
  <div class="cr-toolbox">${TOOLS.map(t => (t === '|' ? '<i class="cr-tsep"></i>' : `<button class="cr-tool" data-tool="${t[0]}" title="${t[1]}${t[2] ? ` (${t[2]})` : ''}">${ICONS[t[0]]}</button>`)).join('')}</div>
  <div class="cr-stage" data-r="stage">
    <div class="cr-corner" title="Drag from a ruler to add a guideline">mm</div>
    <canvas class="cr-rx" data-r="rx" title="Drag down to add a guideline"></canvas>
    <canvas class="cr-ry" data-r="ry" title="Drag right to add a guideline"></canvas>
    <div class="cr-canvas" data-r="wrap"><svg data-r="svg" xmlns="http://www.w3.org/2000/svg"></svg>
      <input class="cr-texted" data-r="texted" hidden spellcheck="false">
      <div class="cr-empty" data-r="empty">File → Import (Ctrl+I) a CorelDRAW PDF, SVG or DXF<br>or draw with Freehand (F5), Rectangle (F6), Ellipse (F7)…</div></div>
  </div>
  <div class="cr-dock" data-r="dock">${DOCK}</div>
  <div class="cr-pal">${LINE_ORDER.map(t => `<button class="cr-sw cr-lt" data-line="${t}" title="Line type: ${LINE_TYPES[t].label}" style="background:${LINE_TYPES[t].color}">${LINE_TYPES[t].label[0]}</button>`).join('')}<i class="cr-palsep"></i>` +
  `<button class="cr-sw cr-none" data-col="" title="No colour · left-click: no fill · right-click: outline back to its line-type colour">✕</button>${PALETTE.map(c => `<button class="cr-sw" data-col="${c}" title="${c} · left-click: fill · right-click: outline" style="background:${c}"></button>`).join('')}</div>
</div>
<div class="cr-status"><span class="cr-pgnav" title="Fold Lab drawings have one page">◂ 1 of 1 ▸ <b>Page 1</b></span><span data-r="pos"></span><span data-r="info"></span><span data-r="lineinfo"></span></div>
<div class="cr-pop" data-r="pop" hidden></div>
<div class="cr-modal" data-r="modal" hidden></div>
<input type="file" data-r="file" accept=".pdf,.ai,.svg,.dxf,.plt,.hpgl,.cdr,.foldlab,.png,.jpg,.jpeg,.bmp,.gif,.webp,application/pdf,image/svg+xml,image/png,image/jpeg" hidden>`;

export function initCorel({ onFold } = {}) {
  const root = document.getElementById('corelApp');
  root.innerHTML = TEMPLATE;
  const R = n => root.querySelector(`[data-r="${n}"]`);
  const svg = R('svg'), wrap = R('wrap');

  // ---------- document + state ----------
  const blankDoc = () => ({ shapes: [], layers: [{ id: 'L1', name: 'Layer 1', visible: true, locked: false }], guides: { h: [], v: [] }, page: { w: 210, h: 297 }, active: 'L1', name: 'dieline', docId: null, dirty: false });
  let D = blankDoc();
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (raw && raw.v === 2) D = { ...blankDoc(), ...raw };
    else {
      const old = JSON.parse(localStorage.getItem('foldlab.corel.v1') || 'null');
      if (Array.isArray(old) && old.length) {
        D.shapes = old.map(s => ({ ...s, layer: 'L1' }));
        const b = bboxOf(D.shapes);
        if (b) D.page = { w: Math.max(210, Math.ceil(b.x + b.w + 10)), h: Math.max(297, Math.ceil(b.y + b.h + 10)) };
      }
    }
  } catch { D = blankDoc(); }

  const st = {
    sel: [], nodeSel: [], tool: 'pick', prevTool: null, lineType: 'cut', view: { x: -20, y: -20, w: 260, h: 340 }, W: 0, H: 0,
    draft: null, hover: null, hoverSnap: null, marquee: null, rotateMode: false, info: '',
    snap: { grid: false, guides: true, objects: true, page: true }, gridStep: 5, showGrid: true, showRulers: true, showGuides: true,
    nudge: 0.5, dup: { x: 5, y: 5 }, rectR: 0, polySides: 5, dimMode: 'aligned', eraserW: 3, freeSmooth: 50, lockRatio: true,
    tf: { mode: 'pos', x: 10, y: 0, rel: true, angle: 90, sx: 100, sy: 100, mh: false, mv: false, w: 0, h: 0, copies: 0 },
    alignTo: 'last', sh: { op: 'weld', keepSrc: false, keepTgt: false }, joinTol: 0.1,
    ct: { dir: 'outside', off: 3, steps: 1, join: 'miter', line: 'bleed' }, fl: { mode: 'round', r: 3 }, sr: { n: 3, dx: 10, dy: 0, mode: 'offset' },
    lightPage: true, alignGuides: true, alignLines: null, textSize: 24, font: 'Arial', editing: null, hideId: null,
    viewMode: 'enhanced', showPage: true, dynGuides: true, hints: true, welcomeAtStart: false, pickFrom: false, lastCmd: null, full: null,
    ui: { std: true, prop: true, tools: true, status: true, palette: true },
  };
  const PREFS = ['lightPage', 'alignGuides', 'showGrid', 'showRulers', 'showGuides', 'nudge', 'gridStep', 'textSize', 'font', 'lockRatio', 'viewMode', 'showPage', 'dynGuides', 'hints', 'welcomeAtStart', 'ui'];
  try { const pr = JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); PREFS.forEach(k => { if (pr[k] != null) st[k] = pr[k]; }); if (pr.snap) st.snap = { ...st.snap, ...pr.snap }; } catch { /* storage off */ }
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify({ ...Object.fromEntries(PREFS.map(k => [k, st[k]])), snap: st.snap })); } catch { /* storage off */ } };
  let recentCache = [];
  const refreshRecent = () => listDocs().then(l => { recentCache = l.slice(0, 8); }).catch(() => {});
  refreshRecent();
  const undoStack = [], redoStack = [];
  let drag = null, fitted = false, saveT = 0, propKey = '', colsKey = '', layersKey = '', clip = null, suppressCtx = false, menuOpen = null;

  // ---------- helpers ----------
  const K = () => (st.W ? st.view.w / st.W : 1);
  const layerOf = s => D.layers.find(l => l.id === s.layer) || D.layers[0];
  const isVisible = s => layerOf(s).visible;
  const isEditable = s => { const l = layerOf(s); return l.visible && !l.locked && !s.locked; };
  const byId = id => D.shapes.find(s => s.id === id);
  const selShapes = () => st.sel.map(byId).filter(Boolean);
  const members = s => (s.gid ? D.shapes.filter(z => z.gid === s.gid) : [s]);
  const cY = y => D.page.h - y; // Corel Y (up from page bottom)
  const msg = (text, kind = 'warn') => { const m = R('msg'); m.textContent = text; m.className = 'msg' + (text ? ' ' + kind : ''); };
  const save = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ v: 2, ...D })); } catch { /* storage blocked or full */ } }, 300);
  };
  const snapDoc = () => ({ shapes: D.shapes, layers: D.layers, guides: D.guides });
  const pushUndo = s => { undoStack.push(s); if (undoStack.length > 150) undoStack.shift(); redoStack.length = 0; };
  function commit(patch, sel) {
    pushUndo(snapDoc());
    Object.assign(D, patch);
    relinkContours();
    if (sel) setSel(sel); else setSel(st.sel);
    D.dirty = true; save(); update();
  }
  const sigOf = list => { const t = JSON.stringify(list.map(s => [s.pts, s.closed])); let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };
  /** live contours: rebuild a contour group when its source shapes changed */
  function relinkContours() {
    const groups = new Map();
    for (const s of D.shapes) if (s.link && s.gid && !groups.has(s.gid)) groups.set(s.gid, s);
    let shapes = D.shapes;
    for (const [gid, s0] of groups) {
      const L = s0.link, srcs = L.src.map(id => shapes.find(z => z.id === id)).filter(Boolean);
      if (srcs.length !== L.src.length) { shapes = shapes.map(z => { if (z.gid !== gid) return z; const c = { ...z }; delete c.link; return c; }); continue; }
      const sig = sigOf(srcs);
      if (sig === L.sig) continue;
      const res = contour(srcs, L.off, L.opts).map(z => ({ ...z, layer: s0.layer, gid, link: { ...L, sig } }));
      shapes = replaced(shapes.filter(z => z.gid === gid).map(z => z.id), res, shapes);
    }
    D.shapes = shapes;
  }
  const undo = () => { if (!undoStack.length) return; redoStack.push(snapDoc()); Object.assign(D, undoStack.pop()); setSel([]); D.dirty = true; save(); update(); };
  const redo = () => { if (!redoStack.length) return; undoStack.push(snapDoc()); Object.assign(D, redoStack.pop()); setSel([]); D.dirty = true; save(); update(); };
  function setSel(ids) {
    const ok = new Set(D.shapes.map(s => s.id));
    st.sel = [...new Set(ids)].filter(id => ok.has(id));
    st.nodeSel = st.nodeSel.filter(n => st.sel.includes(n.id) && byId(n.id) && n.i < (byId(n.id).pts || []).length);
    if (!st.sel.length) st.rotateMode = false;
  }
  /** replace shapes (keeps z-order position of the first removed one) */
  function replaced(removeIds, add, base = D.shapes) {
    const rm = new Set(removeIds), first = base.findIndex(s => rm.has(s.id)), rest = base.filter(s => !rm.has(s.id));
    const at = first < 0 ? rest.length : base.slice(0, first).filter(s => !rm.has(s.id)).length;
    rest.splice(at, 0, ...add);
    return rest;
  }
  const mapSel = (fn, ids = st.sel) => D.shapes.map(s => (ids.includes(s.id) ? fn(s) : s));
  function clones(list, dx = 0, dy = 0) {
    const g = new Map();
    return list.map(s => {
      const c = translateShape(JSON.parse(JSON.stringify(s)), dx, dy);
      c.id = uid();
      if (s.gid) { if (!g.has(s.gid)) g.set(s.gid, s.gid[0] + uid()); c.gid = g.get(s.gid); }
      return c;
    });
  }
  /** selection grouped into units (a group counts as one object) */
  function unitsOf(list) {
    const m = new Map();
    for (const s of list) { const k = s.gid || s.id; if (!m.has(k)) m.set(k, []); m.get(k).push(s); }
    return [...m].map(([key, shapes]) => ({ key, shapes, ids: shapes.map(s => s.id), box: bboxOf(shapes) }));
  }
  const pathSel = () => selShapes().filter(isPath);

  // ---------- view ----------
  function zoomTo(b, pad = 0.06) {
    if (!st.W || !st.H || !b) return;
    const p = Math.max(b.w, b.h) * pad + 2;
    let w = b.w + p * 2, h = b.h + p * 2;
    if (w / h > st.W / st.H) h = (w * st.H) / st.W; else w = (h * st.W) / st.H;
    st.view = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
    renderCanvas();
  }
  const pageBox = () => ({ x: 0, y: 0, w: D.page.w, h: D.page.h });
  const zoomAll = () => zoomTo(bboxOf(D.shapes.filter(isVisible)) || pageBox());
  const zoomPage = () => zoomTo(pageBox(), 0.04);
  function zoomBy(f, at) {
    const v = st.view, p = at || { x: v.x + v.w / 2, y: v.y + v.h / 2 };
    if ((f < 1 && v.w < 1) || (f > 1 && v.w > 50000)) return;
    st.view = { x: p.x - (p.x - v.x) * f, y: p.y - (p.y - v.y) * f, w: v.w * f, h: v.h * f };
    renderCanvas();
  }
  const setZoomPct = pct => { const w = st.W / ((pct / 100) * (96 / 25.4)); zoomBy(w / st.view.w); };
  new ResizeObserver(([e]) => {
    const { width: W, height: H } = e.contentRect;
    if (!W || !H) return;
    st.W = W; st.H = H;
    if (!fitted) { fitted = true; D.shapes.length ? zoomAll() : zoomPage(); } else { st.view.h = (st.view.w * H) / W; renderCanvas(); }
  }).observe(wrap);
  const toWorldXY = (cx, cy) => {
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = svg.createSVGPoint(); p.x = cx; p.y = cy;
    const r = p.matrixTransform(ctm.inverse());
    return { x: r.x, y: r.y };
  };
  const toWorld = e => toWorldXY(e.clientX, e.clientY);
  svg.addEventListener('wheel', e => { e.preventDefault(); zoomBy(e.deltaY > 0 ? 1.15 : 1 / 1.15, toWorld(e)); }, { passive: false });

  // ---------- snapping ----------
  function snapPoint(p, { skipIds, skipNode, noObjects } = {}) {
    const tol = 8 * K();
    let best = null, bd = tol;
    const near = (q, kind) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = { x: q.x, y: q.y, kind }; } };
    if (st.snap.objects && !noObjects) {
      for (const s of D.shapes) {
        if (!isVisible(s) || (skipIds && skipIds.has(s.id))) continue;
        if (isDim(s)) { near(s.a, 'node'); near(s.b, 'node'); continue; }
        if (isText(s)) { near(s, 'node'); continue; }
        s.pts.forEach((q, i) => { if (!(skipNode && skipNode(s, i))) near(q, 'node'); });
        for (let i = 0; i < segCount(s); i++) { const g = segAt(s, i); near(g.curve ? bez(g.a, g.c1, g.c2, g.b, 0.5) : { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 }, 'midpoint'); }
      }
    }
    if (best) return best;
    let x = p.x, y = p.y, kx = null, ky = null, bx = tol, by = tol, ax = null, ay = null;
    const sx = (v, k) => { const d = Math.abs(v - p.x); if (d < bx) { bx = d; x = v; kx = k; ax = null; } };
    const sy = (v, k) => { const d = Math.abs(v - p.y); if (d < by) { by = d; y = v; ky = k; ay = null; } };
    if (st.dynGuides && !noObjects) {
      for (const s of D.shapes) {
        if (!isVisible(s) || !isPath(s) || (skipIds && skipIds.has(s.id))) continue;
        s.pts.forEach((q, i) => {
          if (skipNode && skipNode(s, i)) return;
          const dx = Math.abs(q.x - p.x), dy = Math.abs(q.y - p.y);
          if (dx < bx) { bx = dx; x = q.x; kx = 'align'; ax = q; }
          if (dy < by) { by = dy; y = q.y; ky = 'align'; ay = q; }
        });
      }
    }
    if (st.snap.guides && st.showGuides) { D.guides.v.forEach(v => sx(v, 'guideline')); D.guides.h.forEach(v => sy(v, 'guideline')); }
    if (st.snap.page) { [0, D.page.w / 2, D.page.w].forEach(v => sx(v, 'page')); [0, D.page.h / 2, D.page.h].forEach(v => sy(v, 'page')); }
    if (st.snap.grid && st.gridStep > 0) {
      if (!kx) { x = Math.round(p.x / st.gridStep) * st.gridStep; kx = 'grid'; }
      if (!ky) { y = Math.round(p.y / st.gridStep) * st.gridStep; ky = 'grid'; }
    }
    const lines = [];
    if (ax && kx === 'align') lines.push({ x1: ax.x, y1: ax.y, x2: x, y2: y });
    if (ay && ky === 'align') lines.push({ x1: ay.x, y1: ay.y, x2: x, y2: y });
    return { x, y, kind: kx || ky || null, lines };
  }
  /** Corel alignment guides: line up the moving box's edges / centres with other objects and the page */
  function alignBox(box, others) {
    const tol = 7 * K(), out = { dx: 0, dy: 0, lines: [] };
    const xs = b => [b.x, b.x + b.w / 2, b.x + b.w], ys = b => [b.y, b.y + b.h / 2, b.y + b.h];
    let bx = tol, by = tol, lx = null, ly = null;
    for (const o of others) {
      for (const m of xs(box)) for (const c of xs(o)) { const d = Math.abs(c - m); if (d < bx) { bx = d; out.dx = c - m; lx = { x: c, o }; } }
      for (const m of ys(box)) for (const c of ys(o)) { const d = Math.abs(c - m); if (d < by) { by = d; out.dy = c - m; ly = { y: c, o }; } }
    }
    if (lx) out.lines.push({ x1: lx.x, x2: lx.x, y1: Math.min(box.y, lx.o.y) - 4 * K(), y2: Math.max(box.y + box.h, lx.o.y + lx.o.h) + 4 * K() });
    if (ly) out.lines.push({ y1: ly.y, y2: ly.y, x1: Math.min(box.x, ly.o.x) - 4 * K(), x2: Math.max(box.x + box.w, ly.o.x + ly.o.w) + 4 * K() });
    return out;
  }
  const constrain = (p, from, step = 15) => {
    const dx = p.x - from.x, dy = p.y - from.y, L = Math.hypot(dx, dy), a = Math.round(Math.atan2(dy, dx) / ((step * Math.PI) / 180)) * ((step * Math.PI) / 180);
    return { x: from.x + Math.cos(a) * L, y: from.y + Math.sin(a) * L };
  };
  const ortho = (p, from) => (Math.abs(p.x - from.x) > Math.abs(p.y - from.y) ? { x: p.x, y: from.y } : { x: from.x, y: p.y });

  // ---------- creating shapes ----------
  function addShapes(list, { group = false } = {}) {
    const gid = group && list.length > 1 ? 'g' + uid() : null;
    const made = list.map(s => ({ id: uid(), line: st.lineType, layer: D.active, ...s, ...(gid ? { gid } : {}) }));
    commit({ shapes: [...D.shapes, ...made] }, made.map(s => s.id));
    return made;
  }
  function addPath(pts, closed) {
    const c = cleanNodes(pts, closed);
    if (c.pts.length < 2) return update();
    addShapes([{ pts: c.pts, closed: c.closed }]);
  }
  const setTool = t => {
    if (!t || t === st.tool) return;
    if (st.draft && st.draft.bez && st.draft.bez.length >= 2) finishBezier(false);
    st.tool = t; st.draft = null; st.marquee = null; st.hoverSnap = null; st.rotateMode = false;
    if (t !== 'shape') st.nodeSel = [];
    update();
  };
  function finishBezier(closed) {
    const nodes = st.draft && st.draft.bez;
    st.draft = null;
    if (nodes && nodes.length >= 2) addPath(nodes, closed); else update();
  }

  // ---------- handles (pick tool) ----------
  function selBox() { const ss = selShapes(); return ss.length ? bboxOf(ss) : null; }
  function handlePoints(b) {
    const pad = 5 * K(), x0 = b.x - pad, x1 = b.x + b.w + pad, y0 = b.y - pad, y1 = b.y + b.h + pad, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const out = [];
    for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) {
      if (!hx && !hy) continue;
      if (st.rotateMode && (!hx || !hy)) continue;
      out.push({ hx, hy, x: hx < 0 ? x0 : hx > 0 ? x1 : cx, y: hy < 0 ? y0 : hy > 0 ? y1 : cy });
    }
    return out;
  }
  function handleAt(p) {
    if (st.tool !== 'pick') return null;
    const b = selBox();
    if (!b) return null;
    const tol = 6 * K();
    return handlePoints(b).find(h => Math.abs(h.x - p.x) < tol && Math.abs(h.y - p.y) < tol) || null;
  }
  function guideAt(p, tol) {
    if (!st.showGuides) return null;
    let g = null, bd = tol;
    D.guides.h.forEach((v, idx) => { const d = Math.abs(p.y - v); if (d < bd) { bd = d; g = { axis: 'h', idx }; } });
    D.guides.v.forEach((v, idx) => { const d = Math.abs(p.x - v); if (d < bd) { bd = d; g = { axis: 'v', idx }; } });
    return g;
  }
  function nodeOrHandleAt(p, tol) {
    let best = null, bd = tol;
    const near = (q, r) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = r; } };
    for (const s of pathSel()) {
      const n = s.pts.length;
      for (const ns of st.nodeSel.filter(x => x.id === s.id)) {
        const nd = s.pts[ns.i];
        if (!nd) continue;
        if (nd.in) near(nd.in, { id: s.id, i: ns.i, part: 'in' });
        if (nd.out) near(nd.out, { id: s.id, i: ns.i, part: 'out' });
        const pi = s.closed ? (ns.i - 1 + n) % n : ns.i - 1, ni = s.closed ? (ns.i + 1) % n : ns.i + 1;
        if (s.pts[pi] && s.pts[pi].out) near(s.pts[pi].out, { id: s.id, i: pi, part: 'out' });
        if (s.pts[ni] && s.pts[ni].in) near(s.pts[ni].in, { id: s.id, i: ni, part: 'in' });
      }
      if (best) return best;
    }
    for (const s of pathSel()) s.pts.forEach((q, i) => near(q, { id: s.id, i, part: 'node' }));
    return best;
  }
  const nodeIsSel = (id, i) => st.nodeSel.some(n => n.id === id && n.i === i);

  // ---------- pointer ----------
  let lastDown = { t: 0, x: 0, y: 0 };
  const markCopy = e => { if (e.button === 2 && drag && ['move', 'scale', 'rotate'].includes(drag.mode)) { drag.copy = true; suppressCtx = true; st.info = st.info.includes('(copy)') ? st.info : st.info + '  (copy)'; renderStatus(); } };
  svg.addEventListener('mousedown', markCopy);
  svg.addEventListener('pointerdown', e => {
    closePop();
    if (!R('texted').hidden) finishText(true);
    if (e.button === 2) { markCopy(e); return; }
    svg.setPointerCapture(e.pointerId);
    const p = toWorld(e), k = K(), tol = 6 * k;
    st.info = '';
    if (st.pickFrom && e.button === 0) {
      st.pickFrom = false;
      const h = hitShape(D.shapes, p, tol, isVisible);
      if (!h || st.sel.includes(h.shape.id)) { msg(''); return update(); }
      const src = h.shape;
      commit({ shapes: mapSel(z => {
        const c = { ...z };
        for (const key of ['color', 'fill', 'pen']) { if (src[key] != null) c[key] = src[key]; else delete c[key]; }
        if (isPath(src) && isPath(z)) c.line = src.line;
        if (isText(src) && isText(z)) { c.font = src.font; c.size = src.size; c.tw = measure(z.text, src.font); }
        return c;
      }) });
      return msg('Properties copied.');
    }
    if (e.button === 0) {
      const now = performance.now(), dbl = now - lastDown.t < 380 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 5;
      lastDown = dbl ? { t: 0, x: 0, y: 0 } : { t: now, x: e.clientX, y: e.clientY };
      if (dbl && onDouble(p)) return;
    }
    if (e.button === 1 || (st.tool === 'hand' && e.button === 0)) { drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, view: { ...st.view }, k }; renderCanvas(); return; }
    if (e.button !== 0) return;
    const T = st.tool;

    if (T === 'pick') {
      const hd = handleAt(p);
      if (hd) {
        const b = selBox();
        drag = { mode: st.rotateMode ? 'rotate' : 'scale', h: hd, box: b, start: p, snapshot: D.shapes, ids: [...st.sel], moved: false, copy: false };
        return;
      }
      const h = hitShape(D.shapes, p, tol, isEditable);
      if (h) {
        const s = h.shape, ids = e.ctrlKey ? [s.id] : members(s).map(z => z.id);
        const was = ids.every(id => st.sel.includes(id));
        if (e.shiftKey) { setSel(was ? st.sel.filter(id => !ids.includes(id)) : [...st.sel, ...ids]); st.rotateMode = false; update(); return; }
        if (!was) { setSel(ids); st.rotateMode = false; }
        const anchor = isDim(s) ? s.a : isText(s) ? { x: s.x, y: s.y } : s.pts.reduce((a, q) => (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(a.x - p.x, a.y - p.y) ? q : a), s.pts[0]);
        const others = st.alignGuides ? [...unitsOf(D.shapes.filter(z => isVisible(z) && !st.sel.includes(z.id))).map(u => u.box), pageBox()] : [];
        drag = { mode: 'move', start: p, anchor: { x: anchor.x, y: anchor.y }, snapshot: D.shapes, ids: [...st.sel], moved: false, was, copy: false, box0: bboxOf(selShapes()), others };
        update();
        return;
      }
      const g = guideAt(p, tol);
      if (g) { drag = { mode: 'guide', ...g, snapshot: D.guides, moved: false }; return; }
      if (!e.shiftKey) setSel([]);
      drag = { mode: 'marquee', start: p, base: e.shiftKey ? [...st.sel] : [] };
      st.marquee = { x: p.x, y: p.y, w: 0, h: 0 };
      update();
      return;
    }

    if (T === 'shape') {
      const nh = nodeOrHandleAt(p, tol * 1.3);
      if (nh) {
        if (nh.part === 'node') {
          if (e.shiftKey) st.nodeSel = nodeIsSel(nh.id, nh.i) ? st.nodeSel.filter(n => !(n.id === nh.id && n.i === nh.i)) : [...st.nodeSel, { id: nh.id, i: nh.i }];
          else if (!nodeIsSel(nh.id, nh.i)) st.nodeSel = [{ id: nh.id, i: nh.i }];
          const q = byId(nh.id).pts[nh.i];
          drag = { mode: 'nodes', start: p, anchor: { x: q.x, y: q.y }, snapshot: D.shapes, nodes: st.nodeSel.map(n => ({ ...n })), moved: false };
        } else drag = { mode: 'handle', ...nh, snapshot: D.shapes, moved: false };
        update();
        return;
      }
      const h = hitShape(D.shapes, p, tol, isEditable);
      if (h && st.sel.includes(h.shape.id) && isPath(h.shape) && !h.inside) {
        const g = segAt(h.shape, h.seg);
        if (g.curve) { drag = { mode: 'curve', id: h.shape.id, seg: h.seg, t: Math.max(0.12, Math.min(0.88, h.t)), start: p, snapshot: D.shapes, moved: false }; return; }
        st.nodeSel = [{ id: h.shape.id, i: h.seg }, { id: h.shape.id, i: g.j }];
        drag = { mode: 'nodes', start: p, anchor: { x: g.a.x, y: g.a.y }, snapshot: D.shapes, nodes: st.nodeSel.map(n => ({ ...n })), moved: false };
        update();
        return;
      }
      if (h) { setSel([h.shape.id]); st.nodeSel = []; update(); return; }
      if (!e.shiftKey) st.nodeSel = [];
      drag = { mode: 'nodeMarquee', start: p, base: [...st.nodeSel] };
      st.marquee = { x: p.x, y: p.y, w: 0, h: 0 };
      update();
      return;
    }

    if (T === 'text') {
      const h = hitShape(D.shapes, p, tol, z => isEditable(z) && isText(z));
      if (h) { setSel([h.shape.id]); editText(h.shape); } else editText(null, snapPoint(p));
      return;
    }
    const q = snapPoint(p);
    if (T === 'zoom') { drag = { mode: 'zoombox', start: p }; st.marquee = { x: p.x, y: p.y, w: 0, h: 0 }; return; }
    if (T === 'freehand') { drag = { mode: 'freehand', pts: [{ x: q.x, y: q.y }], start: p, travel: 0 }; return; }
    if (T === 'line2') { drag = { mode: 'line2', a: { x: q.x, y: q.y } }; st.draft = { line: [q, q] }; return; }
    if (T === 'knife') { drag = { mode: 'knife', a: st.draft && st.draft.knifeA ? st.draft.knifeA : { x: q.x, y: q.y }, startP: p }; return; }
    if (T === 'eraser') { drag = { mode: 'erase', pts: [p] }; st.draft = { erase: [p] }; renderCanvas(); return; }
    if (T === 'builder') {
      const rg = builderRegions(); if (!rg) return;
      const f = regionAt(rg, p);
      drag = { mode: 'builder', faces: f ? [f] : [], alt: e.altKey };
      st.builderPick = drag.faces; renderCanvas(); return;
    }
    if (T === 'vsd') {
      const h = hitShape(D.shapes, p, tol, s => isEditable(s) && isPath(s));
      if (!h || h.inside) return;
      const res = virtualSegmentDelete(h.shape, p, D.shapes.filter(isVisible));
      commit({ shapes: replaced([h.shape.id], res) }, []);
      return;
    }
    if (T === 'bezier') {
      const nodes = st.draft && st.draft.bez;
      if (nodes && nodes.length >= 2 && Math.hypot(nodes[0].x - p.x, nodes[0].y - p.y) < tol * 1.5) { finishBezier(true); return; }
      let pt = { x: q.x, y: q.y };
      if (nodes && e.ctrlKey) pt = constrain(pt, nodes[nodes.length - 1]);
      st.draft = { bez: [...(nodes || []), pt] };
      drag = { mode: 'bezdrag', idx: st.draft.bez.length - 1 };
      renderCanvas();
      return;
    }
    if (T === 'dim') {
      const d = st.draft && st.draft.dim;
      if (!d) st.draft = { dim: { a: { x: q.x, y: q.y } } };
      else if (!d.b) d.b = { x: q.x, y: q.y };
      else { st.draft = null; addShapes([{ kind: 'dim', mode: st.dimMode, a: d.a, b: d.b, o: { x: p.x, y: p.y } }]); return; }
      renderCanvas();
      return;
    }
    if (T === 'rect' || T === 'ellipse' || T === 'polygon') { drag = { mode: 'box', start: { x: q.x, y: q.y } }; return; }
  });

  svg.addEventListener('pointermove', e => {
    const p = toWorld(e), k = K();
    st.hover = p;
    const d = drag;
    if (!d) {
      st.hoverSnap = ['freehand', 'line2', 'bezier', 'dim', 'rect', 'ellipse', 'polygon', 'knife'].includes(st.tool) ? snapPoint(p) : null;
      if (st.tool === 'builder') { const rg = builderRegions(true); st.builderHover = rg ? regionAt(rg, p) : null; }
      if (st.tool === 'vsd') { const vh = hitShape(D.shapes, p, 6 * k, s => isEditable(s) && isPath(s)); st.vsdHover = vh && !vh.inside ? vh : null; }
      renderCanvas();
      return;
    }
    if (e.buttons & 2) d.copy = true;
    const moved = d.start ? Math.hypot(p.x - d.start.x, p.y - d.start.y) > 2 * k : true;
    switch (d.mode) {
      case 'pan': st.view = { ...d.view, x: d.view.x - (e.clientX - d.sx) * d.k, y: d.view.y - (e.clientY - d.sy) * d.k }; break;
      case 'move': {
        if (!moved && !d.moved) break;
        d.moved = true;
        let target = { x: d.anchor.x + p.x - d.start.x, y: d.anchor.y + p.y - d.start.y };
        if (e.ctrlKey) target = ortho(target, d.anchor);
        const sn = snapPoint(target, { skipIds: new Set(d.ids) });
        st.hoverSnap = sn.kind ? sn : null;
        d.dx = sn.x - d.anchor.x; d.dy = sn.y - d.anchor.y;
        st.alignLines = null;
        if (st.alignGuides && d.box0 && sn.kind !== 'node' && sn.kind !== 'midpoint') {
          const al = alignBox({ ...d.box0, x: d.box0.x + d.dx, y: d.box0.y + d.dy }, d.others);
          d.dx += al.dx; d.dy += al.dy;
          st.alignLines = al.lines;
          if (al.lines.length) st.hoverSnap = null;
        }
        D.shapes = d.snapshot.map(s => (d.ids.includes(s.id) ? translateShape(s, d.dx, d.dy) : s));
        st.info = `Move  ΔX ${fmt(d.dx)} mm  ΔY ${fmt(-d.dy)} mm${d.copy ? '  (copy)' : ''}`;
        break;
      }
      case 'scale': {
        if (!moved && !d.moved) break;
        d.moved = true;
        const b = d.box, cx = b.x + b.w / 2, cy = b.y + b.h / 2, h = d.h;
        const H = { x: h.hx < 0 ? b.x : h.hx > 0 ? b.x + b.w : cx, y: h.hy < 0 ? b.y : h.hy > 0 ? b.y + b.h : cy };
        const A = e.shiftKey ? { x: cx, y: cy } : { x: h.hx < 0 ? b.x + b.w : h.hx > 0 ? b.x : cx, y: h.hy < 0 ? b.y + b.h : h.hy > 0 ? b.y : cy };
        const q = snapPoint(p, { skipIds: new Set(d.ids) }), v = { x: q.x - A.x, y: q.y - A.y }, d0 = { x: H.x - A.x, y: H.y - A.y };
        let sx = 1, sy = 1;
        if (h.hx && h.hy) { const L = d0.x * d0.x + d0.y * d0.y || 1; sx = sy = (v.x * d0.x + v.y * d0.y) / L; }
        else if (h.hx) sx = d0.x ? v.x / d0.x : 1;
        else sy = d0.y ? v.y / d0.y : 1;
        if (e.ctrlKey) { sx = Math.round(sx) || 1; sy = Math.round(sy) || 1; }
        if (Math.abs(sx) < 1e-4) sx = 1e-4; if (Math.abs(sy) < 1e-4) sy = 1e-4;
        d.sx = sx; d.sy = sy; d.A = A;
        D.shapes = d.snapshot.map(s => (d.ids.includes(s.id) ? scaleShape(s, A.x, A.y, sx, sy) : s));
        st.info = `Scale  ${fmt(sx * 100, 1)}% × ${fmt(sy * 100, 1)}%${d.copy ? '  (copy)' : ''}`;
        break;
      }
      case 'rotate': {
        if (!moved && !d.moved) break;
        d.moved = true;
        const b = d.box, c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        let deg = ((Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(d.start.y - c.y, d.start.x - c.x)) * 180) / Math.PI;
        if (e.ctrlKey) deg = Math.round(deg / 15) * 15;
        d.deg = deg; d.c = c;
        D.shapes = d.snapshot.map(s => (d.ids.includes(s.id) ? rotateShape(s, c.x, c.y, deg) : s));
        let shown = -deg; while (shown > 180) shown -= 360; while (shown < -180) shown += 360;
        st.info = `Rotate  ${fmt(shown, 1)}°${d.copy ? '  (copy)' : ''}`;
        break;
      }
      case 'guide': {
        const sn = snapPoint(p, { noObjects: false });
        const g = { h: [...d.snapshot.h], v: [...d.snapshot.v] };
        g[d.axis][d.idx] = d.axis === 'h' ? sn.y : sn.x;
        D.guides = g; d.moved = true;
        st.info = d.axis === 'h' ? `Guideline  Y ${fmt(cY(sn.y))} mm` : `Guideline  X ${fmt(sn.x)} mm`;
        break;
      }
      case 'marquee': case 'nodeMarquee': case 'zoombox': {
        const r = { x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) };
        st.marquee = r;
        const inside = b => b && b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
        if (d.mode === 'marquee') {
          const ids = unitsOf(D.shapes.filter(isEditable)).filter(u => inside(u.box)).flatMap(u => u.ids);
          setSel([...d.base, ...ids]);
        } else if (d.mode === 'nodeMarquee') {
          const ns = [...d.base];
          for (const s of pathSel()) s.pts.forEach((q, i) => { if (q.x >= r.x && q.x <= r.x + r.w && q.y >= r.y && q.y <= r.y + r.h && !ns.some(n => n.id === s.id && n.i === i)) ns.push({ id: s.id, i }); });
          st.nodeSel = ns;
        }
        break;
      }
      case 'nodes': {
        if (!moved && !d.moved) break;
        d.moved = true;
        let target = { x: d.anchor.x + p.x - d.start.x, y: d.anchor.y + p.y - d.start.y };
        if (e.ctrlKey) target = ortho(target, d.anchor);
        const sn = snapPoint(target, { skipNode: (s, i) => d.nodes.some(n => n.id === s.id && n.i === i) });
        st.hoverSnap = sn.kind ? sn : null;
        const dx = sn.x - d.anchor.x, dy = sn.y - d.anchor.y;
        D.shapes = d.snapshot.map(s => {
          const idx = d.nodes.filter(n => n.id === s.id).map(n => n.i);
          return idx.reduce((r, i) => moveNode(r, i, { x: s.pts[i].x + dx, y: s.pts[i].y + dy }), s);
        });
        st.info = `Move nodes  ΔX ${fmt(dx)}  ΔY ${fmt(-dy)} mm`;
        break;
      }
      case 'handle': {
        d.moved = true;
        const sn = snapPoint(p, { skipIds: new Set([d.id]) });
        D.shapes = d.snapshot.map(s => (s.id === d.id ? moveHandle(s, d.i, d.part, sn) : s));
        break;
      }
      case 'curve': {
        d.moved = true;
        const t = d.t, kk = 1 / (3 * (1 - t) * t * ((1 - t) ** 2 + t * t)), a = (1 - t) * kk, b = t * kk;
        const dx = p.x - d.start.x, dy = p.y - d.start.y;
        D.shapes = d.snapshot.map(s => {
          if (s.id !== d.id) return s;
          const g = segAt(s, d.seg), pts = s.pts.map(q => ({ ...q }));
          pts[d.seg].out = { x: g.c1.x + dx * a, y: g.c1.y + dy * a };
          pts[g.j].in = { x: g.c2.x + dx * b, y: g.c2.y + dy * b };
          return { ...s, pts };
        });
        break;
      }
      case 'freehand': {
        const last = d.pts[d.pts.length - 1];
        const dd = Math.hypot(p.x - last.x, p.y - last.y);
        if (dd > k) { d.pts.push({ x: p.x, y: p.y }); d.travel += dd; }
        st.draft = { free: d.pts };
        break;
      }
      case 'line2': {
        let b = snapPoint(p);
        if (e.ctrlKey) b = constrain(b, d.a);
        d.b = b; st.draft = { line: [d.a, b] };
        st.info = `Length ${fmt(Math.hypot(b.x - d.a.x, b.y - d.a.y))} mm  Angle ${fmt((-Math.atan2(b.y - d.a.y, b.x - d.a.x) * 180) / Math.PI, 1)}°`;
        break;
      }
      case 'knife': {
        let b = snapPoint(p);
        if (e.ctrlKey) b = constrain(b, d.a);
        d.b = b; st.draft = { knife: [d.a, b] };
        break;
      }
      case 'erase': { d.pts.push(p); st.draft = { erase: d.pts }; break; }
      case 'builder': { const rg = builderRegions(true), f = rg && regionAt(rg, p); if (f && !d.faces.includes(f)) d.faces.push(f); st.builderPick = d.faces; st.builderHover = f; break; }
      case 'bezdrag': {
        const nodes = st.draft && st.draft.bez;
        if (!nodes) break;
        const n = nodes[d.idx];
        if (Math.hypot(p.x - n.x, p.y - n.y) > 3 * k) { n.out = { x: p.x, y: p.y }; n.in = { x: 2 * n.x - p.x, y: 2 * n.y - p.y }; n.type = 'symmetric'; }
        break;
      }
      case 'box': {
        let q = snapPoint(p);
        const a = d.start;
        let w = q.x - a.x, h = q.y - a.y;
        if (e.ctrlKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
        const box = e.shiftKey ? { x: a.x - Math.abs(w), y: a.y - Math.abs(h), w: 2 * Math.abs(w), h: 2 * Math.abs(h) } : { x: Math.min(a.x, a.x + w), y: Math.min(a.y, a.y + h), w: Math.abs(w), h: Math.abs(h) };
        d.box = box; st.draft = { box, kind: st.tool };
        st.info = `W ${fmt(box.w)} mm  H ${fmt(box.h)} mm`;
        break;
      }
    }
    renderCanvas();
    renderStatus();
  });

  function endDrag(e) {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.copy) suppressCtx = true;
    const k = K(), p = e ? toWorld(e) : st.hover;
    st.hoverSnap = null; st.info = ''; st.alignLines = null;
    const finishTransform = () => {
      if (!d.moved) return false;
      const moved = D.shapes;
      if (d.copy) {
        const copies = clones(moved.filter(s => d.ids.includes(s.id)));
        pushUndo({ shapes: d.snapshot, layers: D.layers, guides: D.guides });
        D.shapes = [...d.snapshot, ...copies];
        setSel(copies.map(s => s.id));
      } else pushUndo({ shapes: d.snapshot, layers: D.layers, guides: D.guides });
      relinkContours(); D.dirty = true;
      save();
      return true;
    };
    switch (d.mode) {
      case 'move':
        if (!finishTransform() && d.was && !(e && e.shiftKey)) st.rotateMode = !st.rotateMode;
        break;
      case 'scale': case 'rotate': finishTransform(); break;
      case 'nodes': case 'handle': case 'curve':
        if (d.moved) { pushUndo({ shapes: d.snapshot, layers: D.layers, guides: D.guides }); relinkContours(); D.dirty = true; save(); }
        break;
      case 'guide': {
        const r = wrap.getBoundingClientRect();
        if (e && (e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom)) {
          const g = { h: [...d.snapshot.h], v: [...d.snapshot.v] };
          g[d.axis].splice(d.idx, 1);
          D.guides = d.snapshot; commit({ guides: g });
          return;
        }
        if (d.moved) { pushUndo({ shapes: D.shapes, layers: D.layers, guides: d.snapshot }); save(); }
        break;
      }
      case 'marquee': case 'nodeMarquee': st.marquee = null; break;
      case 'zoombox': {
        const r = st.marquee;
        st.marquee = null;
        if (r && r.w > 4 * k && r.h > 4 * k) zoomTo(r, 0);
        else zoomBy(e && e.shiftKey ? 2 : 0.5, p);
        break;
      }
      case 'freehand': {
        st.draft = null;
        if (d.travel < 3 * k) {
          const a = st.freeStart;
          const q = snapPoint(p);
          if (a) { st.freeStart = null; addPath([a, { x: q.x, y: q.y }], false); return; }
          st.freeStart = { x: q.x, y: q.y };
          break;
        }
        st.freeStart = null;
        const end = snapPoint(d.pts[d.pts.length - 1]);
        d.pts[d.pts.length - 1] = { x: end.x, y: end.y };
        const closed = d.pts.length > 3 && Math.hypot(d.pts[0].x - end.x, d.pts[0].y - end.y) < 8 * k;
        const eps = Math.max(0.5, st.freeSmooth / 12) * k;
        let pts = rdp(d.pts, eps);
        if (closed && pts.length > 3) pts = pts.slice(0, -1);
        addPath(pts.length > 2 ? smoothNodes(pts, closed) : pts, closed);
        return;
      }
      case 'line2':
        st.draft = null;
        if (d.b && Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) > 1e-3) { addPath([d.a, d.b], false); return; }
        break;
      case 'knife': {
        const b = d.b;
        if (!b || Math.hypot(b.x - d.a.x, b.y - d.a.y) < 3 * k) { st.draft = st.draft && st.draft.knifeA ? null : { knifeA: d.a }; break; }
        st.draft = null;
        const add = [], rm = [];
        for (const s of D.shapes) {
          if (!isEditable(s) || !isPath(s)) continue;
          const parts = knifeShape(s, d.a, b);
          if (parts.length > 1) { rm.push(s.id); add.push(...parts); }
        }
        if (rm.length) { commit({ shapes: replaced(rm, add) }, add.map(s => s.id)); msg(`Knife: cut ${rm.length} object${rm.length > 1 ? 's' : ''} into ${add.length} pieces.`); return; }
        break;
      }
      case 'builder': {
        st.builderPick = null;
        if (!d.faces.length) break;
        if (d.alt || (e && e.altKey)) {
          const res = punchRegions(D.shapes.filter(z => isEditable(z) && isPath(z)), d.faces);
          if (!res) { msg('Alt+drag punches an area out of closed shapes only — nothing closed covers it.'); break; }
          commit({ shapes: replaced(res.remove, res.add) }, res.add.map(z => z.id));
          msg(`Shape Builder: punched ${d.faces.length} area${d.faces.length > 1 ? 's' : ''} out.`);
          return;
        }
        const add = mergeRegions(d.faces, { line: st.lineType, layer: D.active });
        if (!add.length) break;
        commit({ shapes: [...D.shapes, ...add] }, add.map(z => z.id));
        const a = d.faces.reduce((t, f) => t + f.area, 0);
        msg(`Shape Builder: new closed ${LINE_TYPES[st.lineType].label} shape from ${d.faces.length} area${d.faces.length > 1 ? 's' : ''} (${(a / 100).toFixed(1)} cm²).`);
        return;
      }
      case 'erase': {
        st.draft = null;
        const res = erase(D.shapes.filter(isEditable), d.pts, st.eraserW);
        if (res) { commit({ shapes: replaced(res.remove, res.add) }, []); return; }
        break;
      }
      case 'box': {
        st.draft = null;
        const b = d.box;
        if (!b || b.w < 0.1 || b.h < 0.1) break;
        if (st.tool === 'rect') {
          const s = { pts: rectNodes(b.x, b.y, b.w, b.h), closed: true };
          addShapes([st.rectR > 0 ? filletShape(s, null, st.rectR) : s]);
        } else if (st.tool === 'ellipse') addShapes([{ pts: ellipseNodes(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2), closed: true }]);
        else {
          let pts = polygonNodes(0, 0, 1, 1, Math.max(3, st.polySides | 0));
          const pb = bboxOf([{ pts }]);
          pts = pts.map(q => ({ x: b.x + ((q.x - pb.x) / pb.w) * b.w, y: b.y + ((q.y - pb.y) / pb.h) * b.h }));
          addShapes([{ pts, closed: true }]);
        }
        return;
      }
    }
    update();
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', () => { if (drag && drag.snapshot && Array.isArray(drag.snapshot)) D.shapes = drag.snapshot; drag = null; st.marquee = null; update(); });
  svg.addEventListener('pointerleave', () => { if (!drag) { st.hover = null; st.hoverSnap = null; st.vsdHover = null; renderCanvas(); renderStatus(); } });

  /** double-click (detected in pointerdown, the canvas redraws between clicks); returns true when handled */
  function onDouble(p) {
    const tol = 6 * K();
    if (st.tool === 'bezier' && st.draft && st.draft.bez) { finishBezier(false); return true; }
    if (st.tool === 'shape') {
      const nh = nodeOrHandleAt(p, tol * 1.3);
      if (nh && nh.part === 'node') {
        const s = byId(nh.id), r = deleteNode(s, nh.i);
        st.nodeSel = [];
        commit({ shapes: r ? replaced([s.id], [r]) : D.shapes.filter(z => z.id !== s.id) });
        return true;
      }
      const h = hitShape(D.shapes, p, tol, isEditable);
      if (h && isPath(h.shape) && !h.inside) {
        if (!st.sel.includes(h.shape.id)) setSel([h.shape.id]);
        const { shape, index } = splitSegment(h.shape, h.seg, h.t);
        st.nodeSel = [{ id: shape.id, i: index }];
        commit({ shapes: replaced([shape.id], [shape]) });
        return true;
      }
      return false;
    }
    if (st.tool === 'pick') {
      const h = hitShape(D.shapes, p, tol, isEditable);
      if (h && isText(h.shape)) { setSel([h.shape.id]); editText(h.shape); return true; }
      if (h && isPath(h.shape)) { setSel([h.shape.id]); st.tool = 'shape'; st.nodeSel = []; st.rotateMode = false; update(); return true; }
    }
    return false;
  }

  svg.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (suppressCtx || drag) { suppressCtx = false; return; }
    const p = toWorld(e);
    if (st.tool === 'zoom') { zoomBy(2, p); return; }
    if (st.tool === 'bezier' && st.draft) { finishBezier(false); return; }
    if (st.tool === 'pick') {
      const h = hitShape(D.shapes, p, 6 * K(), isEditable);
      if (h && !st.sel.includes(h.shape.id)) { setSel(members(h.shape).map(s => s.id)); update(); }
    }
    openPop(e.clientX, e.clientY, contextItems());
  });

  // ---------- rulers: drag out guidelines ----------
  ['rx', 'ry'].forEach(n => {
    const c = R(n);
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId);
      const axis = n === 'rx' ? 'h' : 'v';
      drag = { mode: 'newGuide', axis };
    });
    c.addEventListener('pointermove', e => {
      if (!drag || drag.mode !== 'newGuide') return;
      const p = snapPoint(toWorld(e), { noObjects: false });
      drag.val = drag.axis === 'h' ? p.y : p.x;
      st.draft = { guide: { axis: drag.axis, val: drag.val } };
      st.info = drag.axis === 'h' ? `Guideline  Y ${fmt(cY(drag.val))} mm` : `Guideline  X ${fmt(drag.val)} mm`;
      renderCanvas(); renderStatus();
    });
    c.addEventListener('pointerup', e => {
      const d = drag;
      drag = null; st.draft = null;
      if (!d || d.mode !== 'newGuide' || d.val == null) return update();
      const r = wrap.getBoundingClientRect();
      if (e.clientX < r.left || e.clientY < r.top) return update();
      const g = { h: [...D.guides.h], v: [...D.guides.v] };
      g[d.axis].push(r3(d.val));
      st.showGuides = true;
      commit({ guides: g });
    });
  });

  // ---------- commands ----------
  const need = n => () => selShapes().length >= n;
  const needUnits = n => () => unitsOf(selShapes()).length >= n;
  function alignCmd(mode) {
    const us = unitsOf(selShapes());
    if (!us.length) return;
    let target, movers = us;
    const lastId = st.sel[st.sel.length - 1];
    if (st.alignTo === 'page' || us.length === 1) target = pageBox();
    else if (st.alignTo === 'selection') target = bboxOf(selShapes());
    else { const tu = us.find(u => u.ids.includes(lastId)) || us[us.length - 1]; target = tu.box; movers = us.filter(u => u !== tu); }
    const del = new Map();
    for (const u of movers) { const dd = alignDelta(u.box, target, mode); u.ids.forEach(id => del.set(id, dd)); }
    commit({ shapes: D.shapes.map(s => (del.has(s.id) ? translateShape(s, del.get(s.id).dx, del.get(s.id).dy) : s)) });
  }
  function distCmd(axis, mode) {
    const us = unitsOf(selShapes());
    const m = distributeDeltas(us.map(u => ({ key: u.key, box: u.box })), axis, mode);
    if (!m.size) return msg('Select at least 3 objects to distribute.');
    const del = new Map();
    for (const u of us) { const dd = m.get(u.key); if (dd) u.ids.forEach(id => del.set(id, dd)); }
    commit({ shapes: D.shapes.map(s => (del.has(s.id) ? translateShape(s, del.get(s.id).dx, del.get(s.id).dy) : s)) });
  }
  function orderCmd(kind) {
    const sel = new Set(st.sel);
    let a = D.shapes.slice();
    if (kind === 'front') a = [...a.filter(s => !sel.has(s.id)), ...a.filter(s => sel.has(s.id))];
    else if (kind === 'back') a = [...a.filter(s => sel.has(s.id)), ...a.filter(s => !sel.has(s.id))];
    else if (kind === 'forward') { for (let i = a.length - 2; i >= 0; i--) if (sel.has(a[i].id) && !sel.has(a[i + 1].id)) [a[i], a[i + 1]] = [a[i + 1], a[i]]; }
    else for (let i = 1; i < a.length; i++) if (sel.has(a[i].id) && !sel.has(a[i - 1].id)) [a[i], a[i - 1]] = [a[i - 1], a[i]];
    commit({ shapes: a });
  }
  function groupCmd(prefix) {
    if (selShapes().length < 2) return;
    const gid = prefix + uid();
    commit({ shapes: mapSel(s => { const c = { ...s, gid }; delete c.link; return c; }) });
  }
  function ungroupCmd(prefix) {
    commit({ shapes: mapSel(s => { if (!s.gid || (prefix && s.gid[0] !== prefix)) return s; const c = { ...s }; delete c.gid; delete c.link; return c; }) });
  }
  function transformSel(fn, copies = false) {
    const ss = selShapes();
    if (!ss.length) return;
    if (!copies) return commit({ shapes: mapSel(fn) });
    const cs = clones(ss).map(fn);
    commit({ shapes: [...D.shapes, ...cs] }, cs.map(s => s.id));
  }
  const center = () => { const b = selBox(); return { x: b.x + b.w / 2, y: b.y + b.h / 2, b }; };
  function nodeCmd(kind) {
    const ns = st.nodeSel;
    if (!ns.length && kind !== 'reverse' && kind !== 'close' && kind !== 'selectAll') return msg('Select a node with the Shape tool first.');
    let shapes = D.shapes;
    const get = id => shapes.find(s => s.id === id);
    const put = (id, list) => { shapes = (() => { const rm = new Set([id]), first = shapes.findIndex(s => s.id === id), rest = shapes.filter(s => !rm.has(s.id)); rest.splice(first < 0 ? rest.length : first, 0, ...list); return rest; })(); };
    const byShape = new Map();
    ns.forEach(n => { if (!byShape.has(n.id)) byShape.set(n.id, []); byShape.get(n.id).push(n.i); });
    switch (kind) {
      case 'add':
        for (const [id, idx] of byShape) {
          let s = get(id);
          for (const i of idx.sort((a, b) => b - a)) { if (i < segCount(s)) s = splitSegment(s, i, 0.5).shape; }
          put(id, [s]);
        }
        st.nodeSel = [];
        break;
      case 'delete':
        for (const [id, idx] of byShape) {
          let s = get(id);
          for (const i of idx.sort((a, b) => b - a)) { s = s && deleteNode(s, i); }
          put(id, s ? [s] : []);
        }
        st.nodeSel = [];
        break;
      case 'join': {
        if (ns.length !== 2) return msg('Select exactly two end nodes to join (Shift+click).');
        const A = get(ns[0].id), B = get(ns[1].id);
        if (A.id !== B.id) {
          const B2 = moveNode(B, ns[1].i, A.pts[ns[0].i]);
          const j = joinNodes(A, ns[0].i, B2, ns[1].i);
          if (!j) return msg('Only the end nodes of open curves can be joined.');
          put(B.id, []); put(A.id, [j]);
        } else {
          const A2 = moveNode(A, ns[1].i, A.pts[ns[0].i]);
          const j = joinNodes(A2, ns[0].i, A2, ns[1].i);
          if (!j) return msg('Only the end nodes of open curves can be joined.');
          put(A.id, [j]);
        }
        st.nodeSel = [];
        break;
      }
      case 'break':
        for (const [id, idx] of byShape) {
          let parts = [get(id)];
          for (const i of idx.sort((a, b) => b - a)) {
            const target = parts[0];
            if (!target || i >= target.pts.length) continue;
            parts = [...breakAtNode(target, i), ...parts.slice(1)];
          }
          put(id, parts);
        }
        st.nodeSel = [];
        break;
      case 'toLine': case 'toCurve':
        for (const [id, idx] of byShape) {
          let s = get(id);
          for (const i of idx) if (i < segCount(s)) s = kind === 'toLine' ? segToLine(s, i) : segToCurve(s, i);
          put(id, [s]);
        }
        break;
      case 'cusp': case 'smooth': case 'symmetric':
        for (const [id, idx] of byShape) { let s = get(id); for (const i of idx) s = setNodeType(s, i, kind); put(id, [s]); }
        break;
      case 'reverse': for (const s of pathSel()) put(s.id, [{ ...s, pts: reverseNodes(s.pts) }]); st.nodeSel = []; break;
      case 'close': for (const s of pathSel()) if (!s.closed && s.pts.length > 2) put(s.id, [{ ...s, closed: true }]); break;
      case 'selectAll': st.nodeSel = pathSel().flatMap(s => s.pts.map((_, i) => ({ id: s.id, i }))); update(); return;
    }
    commit({ shapes }, [...st.sel, ...shapes.filter(s => !D.shapes.some(z => z.id === s.id)).map(s => s.id)].filter(id => shapes.some(s => s.id === id)));
  }
  function openDock(name) {
    const det = root.querySelector(`[data-dock="${name}"]`);
    if (!det) return;
    det.open = true;
    det.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    det.classList.add('flash'); setTimeout(() => det.classList.remove('flash'), 600);
  }
  function runShaping(op) {
    const ss = selShapes();
    if (ss.length < 2) return msg('Select at least two objects. The last one you select is the target.');
    const target = byId(st.sel[st.sel.length - 1]), sources = ss.filter(s => s.id !== target.id);
    let res;
    if (op === 'weld') res = weld(ss);
    else if (op === 'trim') res = trim(target, sources, true);
    else res = intersect(target, sources, true);
    if (!res) return msg(op === 'weld' ? 'Weld needs closed shapes.' : 'The source objects must be closed shapes.', 'err');
    let remove = res.remove.slice();
    if (op !== 'weld') {
      if (!st.sh.keepSrc) remove.push(...sources.filter(s => isPath(s) && s.closed).map(s => s.id));
      if (op === 'intersect' && !st.sh.keepTgt) remove.push(target.id);
      if (op === 'trim' && st.sh.keepTgt) remove = remove.filter(id => id !== target.id);
    }
    commit({ shapes: replaced(remove, res.add.map(s => ({ ...s, layer: target.layer || D.active }))) }, res.add.map(s => s.id));
  }
  function contourCmd(off, opts) {
    const ss = pathSel();
    if (!ss.length) return msg('Select the dieline outline first (closed shape). Use Join Curves if it is made of loose lines.');
    const res = contour(ss, off, opts);
    if (!res.length) return msg('Contour made nothing — is the offset too big for inside?', 'err');
    const gid = 'k' + uid(), link = { src: ss.map(s => s.id), off, opts, sig: sigOf(ss) };
    commit({ shapes: [...D.shapes, ...res.map(s => ({ ...s, layer: ss[0].layer, gid, link }))] }, res.map(s => s.id));
    msg('Live contour: it follows the original when you edit it. Break Apart (Ctrl+K) makes it a normal object.');
  }
  // ---------- Shape Builder ----------
  let regionCache = { key: null, regions: null };
  function builderRegions(quiet) {
    if (regionCache.key === D.shapes && regionCache.regions) return regionCache.regions;
    try {
      regionCache = { key: D.shapes, regions: buildRegions(D.shapes.filter(z => isVisible(z) && isPath(z))) };
      if (!regionCache.regions.length && !quiet) msg('Shape Builder: no closed areas yet — lines must meet or cross to enclose an area.');
    } catch (err) { regionCache = { key: D.shapes, regions: [] }; if (!quiet) msg(err.message, 'err'); }
    return regionCache.regions;
  }
  function pathfinderCmd(fn, name) {
    const res = fn(pathSel());
    if (!res || !res.add.length) return msg(`${name} needs two or more overlapping closed shapes.`, 'err');
    const layer = pathSel()[0].layer || D.active;
    commit({ shapes: replaced(res.remove, res.add.map(z => ({ ...z, layer }))) }, res.add.map(z => z.id));
    msg(`${name}: ${res.remove.length} → ${res.add.length} object${res.add.length === 1 ? '' : 's'}.`);
  }
  function reduceNodesDialog() {
    const ss = pathSel(), before = ss.reduce((t, z) => t + z.pts.length, 0);
    const m = modal(`<b>Reduce Nodes</b><p class="hint">${ss.length} object${ss.length === 1 ? '' : 's'}, ${before} nodes. Removes nodes that do not change the shape by more than the tolerance.</p>
      <label class="field lbl2">Tolerance (mm)<input class="cr-in" type="number" step="0.05" min="0.01" value="0.1" data-r="tol"></label>
      <label class="field lbl2"><input type="checkbox" data-r="sm"> Smooth curves (corners stay sharp)</label>
      <div class="hint" data-r="res"></div><div class="row"><button class="btn primary" data-ok>OK</button><button class="btn" data-no>Cancel</button></div>`);
    const get = () => { const tol = Math.max(0.01, +m.querySelector('[data-r="tol"]').value || 0.1), sm = m.querySelector('[data-r="sm"]').checked; return ss.map(z => reduceNodes(z, tol, sm)); };
    const show = () => { const r = get(); m.querySelector('[data-r="res"]').textContent = `${before} → ${r.reduce((t, z) => t + z.pts.length, 0)} nodes`; };
    m.querySelectorAll('input').forEach(i => { i.oninput = show; i.onkeydown = ev => ev.stopPropagation(); });
    show();
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelector('[data-ok]').onclick = () => { const r = get(), byId2 = new Map(r.map(z => [z.id, z])); closeModal(); commit({ shapes: D.shapes.map(z => byId2.get(z.id) || z) }); };
  }
  // ---------- Image Trace ----------
  function pickImage(mode, quick) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/bmp,image/gif,image/webp,.png,.jpg,.jpeg,.bmp,.gif,.webp';
    inp.onchange = () => inp.files[0] && traceDialog(inp.files[0], mode, quick);
    inp.click();
  }
  async function loadPixels(file, maxPx = 9e6) {
    const bmp = await createImageBitmap(file);
    const sc = Math.min(1, Math.sqrt(maxPx / (bmp.width * bmp.height)));
    const w = Math.max(1, Math.round(bmp.width * sc)), h = Math.max(1, Math.round(bmp.height * sc));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
    return { img: g.getImageData(0, 0, w, h), scale: sc, srcW: bmp.width, srcH: bmp.height, url: c.toDataURL('image/jpeg', 0.7) };
  }
  async function traceDialog(file, mode = 'centerline', quick = false) {
    let px;
    try { msg(`Reading ${file.name}…`); px = await loadPixels(file); msg(''); } catch (err) { return msg(`Could not read ${file.name}: ${err.message}`, 'err'); }
    let fileDpi = null;
    try { fileDpi = readDpi(await file.slice(0, 256 * 1024).arrayBuffer()); } catch { /* unreadable header */ }
    const o = { mode, colors: 'colors', dpi: fileDpi && fileDpi >= 30 ? fileDpi : 300, threshold: '', detail: 1, smooth: true, speck: 12 };
    const widthMM = () => (px.srcW / o.dpi) * 25.4;
    const run = () => traceImage(px.img, { mode: o.mode, colors: o.colors, threshold: o.threshold === '' ? null : +o.threshold, mmPerPx: widthMM() / px.img.width, tolerance: +o.detail, smooth: o.smooth, minSpeck: +o.speck, layer: D.active });
    const insert = res => {
      if (!res.shapes.length) return msg('Trace found no lines. Try Black & white with a higher threshold, or Outline Trace.', 'err');
      let ns = normalize(res.shapes, 10);
      const b = bboxOf(ns), fresh = !D.shapes.length;
      if (fresh) D.page = { w: Math.max(D.page.w, Math.ceil(b.w + 20)), h: Math.max(D.page.h, Math.ceil(b.h + 20)) };
      else { const dx = (D.page.w - b.w) / 2 - b.x, dy = (D.page.h - b.h) / 2 - b.y; ns = ns.map(z => translateShape(z, dx, dy)); }
      const gid = 'g' + uid(); ns = ns.map(z => ({ ...z, gid }));
      if (fresh) D.name = file.name.replace(/\.[^.]+$/, '');
      setTool('pick');
      commit({ shapes: [...D.shapes, ...ns] }, ns.map(z => z.id));
      if (fresh) zoomAll();
      msg(`Traced ${ns.length} lines · ${b.w.toFixed(1)} × ${b.h.toFixed(1)} mm (grouped — Ctrl+U to ungroup). ${res.info.filter(i => i.count).map(i => `${i.name} → ${LINE_TYPES[i.line].label} (${i.count})`).join(', ')}. Check the size against a known panel.`);
    };
    if (quick) return insert(run());
    const m = modal(`<b>${o.mode === 'outline' ? 'Outline' : 'Centerline'} Trace — ${esc(file.name)}</b>
      <div class="cr-trace" style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap"><div class="cr-trace-v" data-r="tv" style="position:relative;width:440px;height:300px;background:#fff;border:1px solid #444;overflow:hidden"></div>
      <div class="cr-trace-o" style="display:grid;gap:6px;min-width:230px">
      <label class="field lbl2">Trace type<select class="cr-in" data-o="mode"><option value="centerline">Centerline (thin lines → single lines)</option><option value="outline">Outline (filled areas → closed shapes)</option></select></label>
      <label class="field lbl2">Colours<select class="cr-in" data-o="colors"><option value="colors">By colour → Cut / Crease / Perf / Bleed</option><option value="bw">Black &amp; white (all one line type)</option></select></label>
      <label class="field lbl2">Threshold (B&amp;W, blank = auto)<input class="cr-in" type="number" min="0" max="255" data-o="threshold" placeholder="auto"></label>
      <label class="field lbl2">Image resolution (dpi)${fileDpi ? ` — file says ${fileDpi}` : ' — not in file, 300 assumed'}<input class="cr-in" type="number" min="10" max="4800" data-o="dpi"></label>
      <div class="hint" data-r="size"></div>
      <label class="field lbl2">Detail (lower = more nodes)<input class="cr-in" type="range" min="0.3" max="4" step="0.1" data-o="detail"></label>
      <label class="field lbl2">Remove specks smaller than (px)<input class="cr-in" type="number" min="0" max="5000" data-o="speck"></label>
      <label class="field lbl2"><input type="checkbox" data-o="smooth"> Smooth curves (corners stay sharp)</label>
      <div class="hint" data-r="stat"></div></div></div>
      <div class="row"><button class="btn primary" data-ok>OK</button><button class="btn" data-no>Cancel</button></div>`);
    m.firstElementChild.style.width = 'min(760px, 96%)'; m.firstElementChild.style.maxHeight = '92%';
    const el = k2 => m.querySelector(`[data-o="${k2}"]`);
    for (const k2 of Object.keys(o)) { const e2 = el(k2); if (!e2) continue; if (e2.type === 'checkbox') e2.checked = o[k2]; else e2.value = o[k2]; }
    let last = null, t = 0;
    const preview = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const t0 = performance.now();
        try { last = run(); } catch (err) { m.querySelector('[data-r="stat"]').textContent = err.message; return; }
        const W = px.img.width, H = px.img.height, k2 = widthMM() / W, fit = Math.min(440 / W, 300 / H);
        const paths = last.shapes.map(z => `<path d="${toD(z)}" fill="none" stroke="${z.color || LINE_TYPES[z.line].color}" stroke-width="${1.2 / fit * k2}" vector-effect="non-scaling-stroke"/>`).join('');
        m.querySelector('[data-r="tv"]').innerHTML = `<img src="${px.url}" style="position:absolute;left:0;top:0;width:${W * fit}px;height:${H * fit}px;opacity:.35"><svg style="position:absolute;left:0;top:0" width="${W * fit}" height="${H * fit}" viewBox="0 0 ${W * k2} ${H * k2}">${paths}</svg>`;
        m.querySelector('[data-r="stat"]').innerHTML = `${last.shapes.length} lines, ${last.shapes.reduce((a, z) => a + z.pts.length, 0)} nodes · ${Math.round(performance.now() - t0)} ms<br>` + last.info.filter(i => i.count).map(i => `<span style="color:${i.hex === '#000000' ? 'inherit' : i.hex}">■</span> ${i.name} → ${LINE_TYPES[i.line].label}: ${i.count}`).join('<br>');
      }, 150);
      m.querySelector('[data-r="size"]').textContent = `Size: ${widthMM().toFixed(1)} × ${((px.srcH / o.dpi) * 25.4).toFixed(1)} mm${px.scale < 1 ? ` (traced at ${Math.round(px.scale * 100)}% — large image)` : ''}`;
    };
    m.querySelectorAll('[data-o]').forEach(e2 => {
      e2.onkeydown = ev => ev.stopPropagation();
      e2.oninput = e2.onchange = () => { const k2 = e2.dataset.o; o[k2] = e2.type === 'checkbox' ? e2.checked : e2.value; if (k2 === 'dpi') o.dpi = Math.max(10, +e2.value || 300); preview(); };
    });
    preview();
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelector('[data-ok]').onclick = () => { clearTimeout(t); const res = last || run(); closeModal(); insert(res); };
  }
  // ---------- Cutting plotter (HP-GL / PLT) ----------
  function plotterDialog() {
    let pens = { ...DEFAULT_PENS };
    try { pens = { ...pens, ...JSON.parse(localStorage.getItem('foldlab-corel-pens') || '{}') }; } catch { /* storage off */ }
    const o = { creaseFirst: true, insideFirst: true, optimise: true, mirror: false };
    const m = modal(`<b>Cutting Plotter (PLT / HP-GL)</b>
      <p class="hint">For sample-cutting tables and plotters (Kongsberg, Zünd, Graphtec, Summa…). Set the pen / tool number your cutter uses for each line type — 0 = do not send.</p>
      <div style="display:grid;grid-template-columns:auto 70px;gap:4px 10px;align-items:center">${['cut', 'crease', 'perf', 'bleed'].map(t2 => `<span><span style="color:${LINE_TYPES[t2].color}">■</span> ${LINE_TYPES[t2].label}</span><input class="cr-in" type="number" min="0" max="16" data-pen="${t2}" value="${pens[t2]}">`).join('')}</div>
      <label class="field lbl2"><input type="checkbox" data-o="creaseFirst" checked> Creases and perfs before cuts</label>
      <label class="field lbl2"><input type="checkbox" data-o="insideFirst" checked> Inside cuts (windows, holes) before the outline</label>
      <label class="field lbl2"><input type="checkbox" data-o="optimise" checked> Shortest travel between lines</label>
      <label class="field lbl2"><input type="checkbox" data-o="mirror"> Mirror (cutting from the back of the board)</label>
      <div class="hint" data-r="stat"></div>
      <div class="row"><button class="btn primary" data-ok>Save .plt</button><button class="btn" data-no>Cancel</button></div>`);
    const build = () => buildHPGL(visibleShapes(), { pens, toolOrder: o.creaseFirst ? ['crease', 'perf', 'cut'] : ['cut', 'crease', 'perf'], insideFirst: o.insideFirst, optimise: o.optimise, mirror: o.mirror });
    const show = () => { const r = build(); m.querySelector('[data-r="stat"]').textContent = `${r.jobs} lines · ${(r.cutLen / 1000).toFixed(2)} m of cutting/creasing · ${(r.travel / 1000).toFixed(2)} m travel · ${r.size.w.toFixed(1)} × ${r.size.h.toFixed(1)} mm`; };
    m.querySelectorAll('[data-pen]').forEach(i => { i.onkeydown = ev => ev.stopPropagation(); i.oninput = () => { pens[i.dataset.pen] = Math.max(0, Math.min(16, i.value | 0)); show(); }; });
    m.querySelectorAll('[data-o]').forEach(i => { i.onchange = () => { o[i.dataset.o] = i.checked; show(); }; });
    show();
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelector('[data-ok]').onclick = () => {
      const r = build();
      try { localStorage.setItem('foldlab-corel-pens', JSON.stringify(pens)); } catch { /* storage off */ }
      closeModal();
      download(new Blob([r.text], { type: 'application/vnd.hp-hpgl' }), `${exportName()}.plt`);
      msg(`PLT saved: ${r.jobs} lines, ${(r.cutLen / 1000).toFixed(2)} m. Pens: ${Object.entries(pens).filter(([, v]) => v).map(([k2, v]) => `${LINE_TYPES[k2].label}=P${v}`).join(', ')}. Units 40 per mm, origin bottom-left.`);
    };
  }
  function exportName() { return safeName(D.name || 'dieline'); }
  function visibleShapes() { return D.shapes.filter(isVisible); }

  const CMD = {
    new: { label: 'New', key: 'Ctrl+N', run: () => { if (D.shapes.length || D.guides.h.length || D.guides.v.length) { commit({ shapes: [], guides: { h: [], v: [] } }, []); } D.name = 'dieline'; D.docId = null; D.dirty = false; save(); updateTitle(); msg(''); zoomPage(); } },
    import: { label: 'Import…', key: 'Ctrl+I', run: () => R('file').click() },
    exportSvg: { label: 'Export SVG…', key: 'Ctrl+E', en: () => visibleShapes().length, run: () => download(new Blob([buildSVG(visibleShapes())], { type: 'image/svg+xml' }), `${exportName()}.svg`) },
    exportEps: { label: 'Export EPS…', en: () => visibleShapes().length, run: () => { download(new Blob([buildEPS(visibleShapes(), { page: D.page, title: D.name || 'dieline' })], { type: 'application/postscript' }), `${exportName()}.eps`); msg('EPS saved: lines are spot colours CutContour / Crease / Perforation / Bleed. In CorelDRAW X7 use File → Import.'); } },
    exportAi: { label: 'Export AI (PDF-compatible)…', en: () => visibleShapes().length, run: () => publishPDF('ai') },
    exportPlt: { label: 'Cutting Plotter (PLT)…', en: () => visibleShapes().some(isPath), run: () => plotterDialog() },
    traceImport: { label: 'Import Bitmap and Trace…', run: () => pickImage('centerline') },
    quickTrace: { label: 'Quick Trace…', run: () => pickImage('centerline', true) },
    centerTrace: { label: 'Centerline Trace…', run: () => pickImage('centerline') },
    outlineTrace: { label: 'Outline Trace…', run: () => pickImage('outline') },
    simplifyOv: { label: 'Simplify', en: need(2), run: () => pathfinderCmd(simplifyOverlaps, 'Simplify') },
    exclude: { label: 'Exclude (XOR)', en: need(2), run: () => pathfinderCmd(exclude, 'Exclude') },
    divide: { label: 'Divide', en: need(2), run: () => pathfinderCmd(divide, 'Divide') },
    builderTool: { label: 'Shape Builder Tool', key: 'Shift+M', run: () => setTool('builder') },
    reduceNodes: { label: 'Reduce Nodes…', en: () => pathSel().length, run: () => reduceNodesDialog() },
    exportDxf: { label: 'Export DXF…', en: () => visibleShapes().length, run: () => download(new Blob([buildDXF(visibleShapes())], { type: 'application/dxf' }), `${exportName()}.dxf`) },
    fold: { label: 'Fold in 3D →', en: () => visibleShapes().some(isPath), run: () => onFold && onFold(buildSVG(visibleShapes().filter(isPath), { dims: false, texts: false, typeColors: true }), `${exportName()}.svg`) },
    open: { label: 'Open…', key: 'Ctrl+O', run: () => openDialog() },
    recent: { label: 'Open Recent', run: () => {} },
    save: { label: 'Save', key: 'Ctrl+S', run: () => saveDocCmd(false) },
    saveAs: { label: 'Save As…', key: 'Ctrl+Shift+S', run: () => saveDocCmd(true) },
    saveFile: { label: 'Save to File (.foldlab)…', run: () => download(new Blob([JSON.stringify({ foldlab: 'corel', v: 2, name: D.name, ...docData() })], { type: 'application/json' }), `${exportName()}.foldlab`) },
    togglePage: { label: 'White Page', on: () => st.lightPage, run: () => { st.lightPage = !st.lightPage; update(); } },
    toggleAlign: { label: 'Alignment Guides', key: 'Alt+Shift+A', on: () => st.alignGuides, run: () => { st.alignGuides = !st.alignGuides; update(); } },
    toggle3d: { label: 'Live 3D Preview', on: () => root.querySelector('[data-dock="preview"]').open, run: () => { const d = root.querySelector('[data-dock="preview"]'); d.open = !d.open; if (d.open) openDock('preview'); update(); } },
    snapMenu: { label: 'Snap To', run: () => { const r = root.querySelector('[data-cmd="snapMenu"]').getBoundingClientRect(); setTimeout(() => openPop(r.left, r.bottom, ['snapGrid', 'snapGuides', 'snapObjects', 'snapPage', '-', 'toggleAlign'])); } },
    lockObj: { label: 'Lock Object', en: need(1), run: () => commit({ shapes: mapSel(s => ({ ...s, locked: true })) }, []) },
    unlockAll: { label: 'Unlock All Objects', en: () => D.shapes.some(s => s.locked), run: () => commit({ shapes: D.shapes.map(s => { if (!s.locked) return s; const c = { ...s }; delete c.locked; return c; }) }) },
    undo: { label: 'Undo', key: 'Ctrl+Z', en: () => undoStack.length, run: undo },
    redo: { label: 'Redo', key: 'Ctrl+Shift+Z', en: () => redoStack.length, run: redo },
    cut: { label: 'Cut', key: 'Ctrl+X', en: need(1), run: () => { CMD.copy.run(); CMD.delete.run(); } },
    copy: { label: 'Copy', key: 'Ctrl+C', en: need(1), run: () => { const ids = new Set(st.sel); clip = D.shapes.filter(s => ids.has(s.id)).map(s => JSON.parse(JSON.stringify(s))); } },
    paste: { label: 'Paste', key: 'Ctrl+V', en: () => clip && clip.length, run: () => { const cs = clones(clip).map(s => ({ ...s, layer: D.layers.some(l => l.id === s.layer) ? s.layer : D.active })); commit({ shapes: [...D.shapes, ...cs] }, cs.map(s => s.id)); } },
    delete: { label: 'Delete', key: 'Delete', en: () => st.sel.length || st.nodeSel.length, run: () => { if (st.tool === 'shape' && st.nodeSel.length) return nodeCmd('delete'); const ids = new Set(st.sel); commit({ shapes: D.shapes.filter(s => !ids.has(s.id)) }, []); } },
    duplicate: { label: 'Duplicate', key: 'Ctrl+D', en: need(1), run: () => { const ids = new Set(st.sel); const cs = clones(D.shapes.filter(s => ids.has(s.id)), st.dup.x, -st.dup.y); commit({ shapes: [...D.shapes, ...cs] }, cs.map(s => s.id)); } },
    stepRepeat: { label: 'Step and Repeat…', key: 'Ctrl+Shift+D', run: () => openDock('step') },
    selectAll: { label: 'Select All', key: 'Ctrl+A', run: () => { if (st.tool === 'shape' && st.sel.length) return nodeCmd('selectAll'); setSel(D.shapes.filter(isEditable).map(s => s.id)); update(); } },
    selectAllNodes: { label: 'Select All Nodes', en: () => st.sel.length, run: () => { if (st.tool !== 'shape') { st.tool = 'shape'; } nodeCmd('selectAll'); } },
    zoomPage: { label: 'Zoom to Page', key: 'Shift+F4', run: zoomPage },
    zoomAll: { label: 'Zoom to All Objects', key: 'F4', run: zoomAll },
    zoomSel: { label: 'Zoom to Selected', key: 'Shift+F2', en: need(1), run: () => zoomTo(selBox()) },
    zoomOut: { label: 'Zoom Out', key: 'F3', run: () => zoomBy(2) },
    zoom100: { label: 'Zoom 100%', run: () => setZoomPct(100) },
    toggleRulers: { label: 'Rulers', key: 'Alt+Shift+R', on: () => st.showRulers, run: () => { st.showRulers = !st.showRulers; update(); } },
    toggleGrid: { label: 'Document Grid', on: () => st.showGrid, run: () => { st.showGrid = !st.showGrid; update(); } },
    toggleGuides: { label: 'Guidelines', on: () => st.showGuides, run: () => { st.showGuides = !st.showGuides; update(); } },
    snapGrid: { label: 'Snap to Document Grid', key: 'Ctrl+Y', on: () => st.snap.grid, run: () => { st.snap.grid = !st.snap.grid; update(); } },
    snapGuides: { label: 'Snap to Guidelines', on: () => st.snap.guides, run: () => { st.snap.guides = !st.snap.guides; update(); } },
    snapObjects: { label: 'Snap to Objects', key: 'Alt+Z', on: () => st.snap.objects, run: () => { st.snap.objects = !st.snap.objects; update(); } },
    snapPage: { label: 'Snap to Page', on: () => st.snap.page, run: () => { st.snap.page = !st.snap.page; update(); } },
    clearGuides: { label: 'Delete All Guidelines', en: () => D.guides.h.length + D.guides.v.length, run: () => commit({ guides: { h: [], v: [] } }) },
    transform: { label: 'Transformations…', run: () => openDock('transform') },
    alignDock: { label: 'Align and Distribute…', key: 'Ctrl+Shift+A', run: () => openDock('align') },
    alignLeft: { label: 'Align Left', key: 'L', en: need(1), run: () => alignCmd('left') },
    alignRight: { label: 'Align Right', key: 'R', en: need(1), run: () => alignCmd('right') },
    alignTop: { label: 'Align Top', key: 'T', en: need(1), run: () => alignCmd('top') },
    alignBottom: { label: 'Align Bottom', key: 'B', en: need(1), run: () => alignCmd('bottom') },
    alignCx: { label: 'Align Centers Vertically', key: 'C', en: need(1), run: () => alignCmd('cx') },
    alignCy: { label: 'Align Centers Horizontally', key: 'E', en: need(1), run: () => alignCmd('cy') },
    alignPage: { label: 'Center to Page', key: 'P', en: need(1), run: () => { const b = selBox(), dd = alignDelta(b, pageBox(), 'cx'), de = alignDelta(b, pageBox(), 'cy'); commit({ shapes: mapSel(s => translateShape(s, dd.dx, de.dy)) }); } },
    distCx: { label: 'Distribute centres horizontally', run: () => distCmd('x', 'center') },
    distGx: { label: 'Distribute spacing horizontally', run: () => distCmd('x', 'gap') },
    distCy: { label: 'Distribute centres vertically', run: () => distCmd('y', 'center') },
    distGy: { label: 'Distribute spacing vertically', run: () => distCmd('y', 'gap') },
    toFront: { label: 'To Front of Page', key: 'Shift+PageUp', en: need(1), run: () => orderCmd('front') },
    toBack: { label: 'To Back of Page', key: 'Shift+PageDown', en: need(1), run: () => orderCmd('back') },
    forward: { label: 'Forward One', key: 'Ctrl+PageUp', en: need(1), run: () => orderCmd('forward') },
    backward: { label: 'Back One', key: 'Ctrl+PageDown', en: need(1), run: () => orderCmd('backward') },
    group: { label: 'Group', key: 'Ctrl+G', en: need(2), run: () => groupCmd('g') },
    ungroup: { label: 'Ungroup', key: 'Ctrl+U', en: () => selShapes().some(s => s.gid && s.gid[0] === 'g'), run: () => ungroupCmd('g') },
    ungroupAll: { label: 'Ungroup All', en: () => selShapes().some(s => s.gid), run: () => ungroupCmd(null) },
    combine: { label: 'Combine', key: 'Ctrl+L', en: need(2), run: () => groupCmd('c') },
    breakApart: { label: 'Break Apart', key: 'Ctrl+K', en: () => selShapes().some(s => s.gid), run: () => ungroupCmd(null) },
    mirrorH: { label: 'Mirror Horizontally', en: need(1), run: () => { const c = center(); transformSel(s => scaleShape(s, c.x, c.y, -1, 1)); } },
    mirrorV: { label: 'Mirror Vertically', en: need(1), run: () => { const c = center(); transformSel(s => scaleShape(s, c.x, c.y, 1, -1)); } },
    weld: { label: 'Weld', en: need(2), run: () => runShaping('weld') },
    trim: { label: 'Trim', en: need(2), run: () => runShaping('trim') },
    intersect: { label: 'Intersect', en: need(2), run: () => runShaping('intersect') },
    shapingDock: { label: 'Shaping…', run: () => openDock('shaping') },
    shApply: { label: 'Apply shaping', run: () => runShaping(st.sh.op) },
    joinCurvesDock: { label: 'Join Curves', run: () => openDock('join') },
    joinCurves: {
      label: 'Join curves', run: () => {
        const ss = pathSel();
        if (ss.length < 1) return msg('Select the lines to join (Ctrl+A for all).');
        const res = joinCurves(ss, st.joinTol);
        commit({ shapes: replaced(ss.map(s => s.id), res) }, res.map(s => s.id));
        msg(`Join Curves: ${ss.length} → ${res.length} object${res.length === 1 ? '' : 's'} (${res.filter(s => s.closed).length} closed).`);
      },
    },
    closePath: { label: 'Close Path', en: () => pathSel().some(s => !s.closed), run: () => nodeCmd('close') },
    contourDock: { label: 'Contour…', key: 'Ctrl+F9', run: () => openDock('contour') },
    ctApply: { label: 'Apply contour', run: () => contourCmd(+st.ct.off, { steps: Math.max(1, st.ct.steps | 0), inside: st.ct.dir === 'inside', join: st.ct.join, line: st.ct.line }) },
    bleed3: { label: 'Add 3 mm bleed', run: () => contourCmd(3, { join: 'miter', line: 'bleed' }) },
    filletDock: { label: 'Fillet / Scallop / Chamfer…', run: () => openDock('fillet') },
    flApply: {
      label: 'Apply fillet', run: () => {
        const r = +st.fl.r, ns = st.tool === 'shape' ? st.nodeSel : [];
        if (!(r > 0)) return msg('Enter a radius above 0.');
        const targets = ns.length ? [...new Set(ns.map(n => n.id))] : pathSel().map(s => s.id);
        if (!targets.length) return msg('Select objects (or nodes with the Shape tool) first.');
        st.nodeSel = [];
        commit({ shapes: D.shapes.map(s => (targets.includes(s.id) ? filletShape(s, ns.length ? ns.filter(n => n.id === s.id).map(n => n.i) : null, r, st.fl.mode) : s)) });
      },
    },
    tfApply: {
      label: 'Apply', run: () => {
        const ss = selShapes();
        if (!ss.length) return msg('Select objects first.');
        const t = st.tf, c = center(), n = Math.max(0, t.copies | 0);
        let step;
        if (t.mode === 'pos') {
          const dx = t.rel ? +t.x : +t.x - c.x, dy = t.rel ? -t.y : cY(+t.y) - c.y;
          step = k => s => translateShape(s, dx * k, dy * k);
        } else if (t.mode === 'rot') step = k => s => rotateShape(s, c.x, c.y, -t.angle * k);
        else if (t.mode === 'scale') {
          const sx = (t.sx / 100) * (t.mh ? -1 : 1), sy = (t.sy / 100) * (t.mv ? -1 : 1);
          step = k => s => scaleShape(s, c.x, c.y, sx ** k, sy ** k);
        } else {
          const sx = c.b.w ? t.w / c.b.w : 1, sy = c.b.h ? t.h / c.b.h : 1;
          step = () => s => scaleShape(s, c.x, c.y, sx, sy);
        }
        if (!n) return commit({ shapes: mapSel(step(1)) });
        const all = [];
        for (let k = 1; k <= n; k++) all.push(...clones(ss).map(step(k)));
        commit({ shapes: [...D.shapes, ...all] }, all.map(s => s.id));
      },
    },
    srApply: {
      label: 'Apply', run: () => {
        const ss = selShapes();
        if (!ss.length) return msg('Select objects first.');
        const b = selBox(), n = Math.max(1, st.sr.n | 0);
        const dx = st.sr.mode === 'spacing' ? (st.sr.dx ? Math.sign(st.sr.dx) * (b.w + Math.abs(st.sr.dx)) : 0) : +st.sr.dx;
        const dy = st.sr.mode === 'spacing' ? (st.sr.dy ? -Math.sign(st.sr.dy) * (b.h + Math.abs(st.sr.dy)) : 0) : -st.sr.dy;
        const all = [];
        for (let k = 1; k <= n; k++) all.push(...clones(ss, dx * k, dy * k));
        commit({ shapes: [...D.shapes, ...all] }, all.map(s => s.id));
      },
    },
    newLayer: { label: 'New layer', run: () => { const id = 'L' + uid(); D.active = id; commit({ layers: [...D.layers, { id, name: `Layer ${D.layers.length + 1}`, visible: true, locked: false }] }); } },
    delLayer: {
      label: 'Delete layer', run: () => {
        if (D.layers.length < 2) return msg('A drawing needs at least one layer.');
        const id = D.active, keep = D.layers.filter(l => l.id !== id), to = keep[0].id;
        D.active = to;
        commit({ layers: keep, shapes: D.shapes.map(s => (s.layer === id ? { ...s, layer: to } : s)) });
        msg(`Layer deleted; its objects moved to ${keep[0].name}.`);
      },
    },
    shortcuts: { label: 'Product Help (keyboard shortcuts)…', key: 'F1', run: () => openPop(root.getBoundingClientRect().left + 80, root.getBoundingClientRect().top + 60, null, shortcutsHTML()) },
    // property-bar only
    portrait: { label: 'Portrait', run: () => { const { w, h } = D.page; if (w > h) { D.page = { w: h, h: w }; save(); update(); } } },
    landscape: { label: 'Landscape', run: () => { const { w, h } = D.page; if (h > w) { D.page = { w: h, h: w }; save(); update(); } } },
    pageFit: { label: 'Fit page to drawing', run: () => { const b = bboxOf(D.shapes); if (!b) return; const dx = 10 - b.x, dy = 10 - b.y; D.page = { w: Math.ceil(b.w + 20), h: Math.ceil(b.h + 20) }; commit({ shapes: D.shapes.map(s => translateShape(s, dx, dy)), guides: { h: D.guides.h.map(v => v + dy), v: D.guides.v.map(v => v + dx) } }); zoomPage(); } },
    nAdd: { label: 'Add node', run: () => nodeCmd('add') }, nDel: { label: 'Delete node', run: () => nodeCmd('delete') },
    nJoin: { label: 'Join two nodes', run: () => nodeCmd('join') }, nBreak: { label: 'Break curve', run: () => nodeCmd('break') },
    nLine: { label: 'Convert to line', run: () => nodeCmd('toLine') }, nCurve: { label: 'Convert to curve', run: () => nodeCmd('toCurve') },
    nCusp: { label: 'Cusp node', run: () => nodeCmd('cusp') }, nSmooth: { label: 'Smooth node', run: () => nodeCmd('smooth') }, nSym: { label: 'Symmetrical node', run: () => nodeCmd('symmetric') },
    nRev: { label: 'Reverse direction', run: () => nodeCmd('reverse') }, nClose: { label: 'Extend curve to close', run: () => nodeCmd('close') },
    nAll: { label: 'Select all nodes', run: () => nodeCmd('selectAll') },
    zoomIn: { label: 'Zoom In', run: () => zoomBy(0.5) },
    close: { label: 'Close', run: () => CMD.new.run() },
    closeAll: { label: 'Close All', run: () => CMD.new.run() },
    revert: { label: 'Revert', en: () => !!(D.docId && D.dirty), run: () => openDocById(D.docId) },
    publishPdf: { label: 'Publish to PDF…', en: () => visibleShapes().length, run: () => publishPDF() },
    print: { label: 'Print…', key: 'Ctrl+P', en: () => visibleShapes().length, run: () => printPage() },
    printPreview: { label: 'Print Preview…', en: () => visibleShapes().length, run: () => fullPreview(false) },
    docProps: { label: 'Document Properties…', run: () => docPropsDialog() },
    exit: { label: 'Exit (back to 3D Fold)', run: () => { const t = document.querySelector('.tab[data-tab="fold"]'); if (t) t.click(); } },
    repeat: { label: 'Repeat', key: 'Ctrl+R', en: () => !!(st.lastCmd && CMD[st.lastCmd] && (!CMD[st.lastCmd].en || CMD[st.lastCmd].en())), run: () => CMD[st.lastCmd].run() },
    undoManager: { label: 'Undo Manager', run: () => undoManagerDialog() },
    clone: { label: 'Clone', en: need(1), run: () => { const ids = new Set(st.sel); const cs = clones(D.shapes.filter(z => ids.has(z.id))); commit({ shapes: [...D.shapes, ...cs] }, cs.map(z => z.id)); } },
    copyProps: { label: 'Copy Properties From…', en: need(1), run: () => { st.pickFrom = true; msg('Click the object to copy its line type, colours and outline width from.'); update(); } },
    selAllObjects: { label: 'Objects', run: () => { setTool('pick'); setSel(D.shapes.filter(isEditable).map(z => z.id)); update(); } },
    selAllText: { label: 'Text', run: () => { setTool('pick'); setSel(D.shapes.filter(z => isEditable(z) && isText(z)).map(z => z.id)); update(); } },
    findText: { label: 'Find Text…', run: () => findReplaceDialog(false) },
    replaceText: { label: 'Replace Text…', run: () => findReplaceDialog(true) },
    fullscreen: { label: 'Full-screen Preview', key: 'F9', run: () => fullPreview(false) },
    previewSel: { label: 'Preview Selected Only', en: need(1), run: () => fullPreview(true) },
    showPage: { label: 'Page Border', on: () => st.showPage, run: () => { st.showPage = !st.showPage; update(); } },
    switchOrient: { label: 'Switch Page Orientation', run: () => { D.page = { w: D.page.h, h: D.page.w }; D.dirty = true; save(); update(); zoomPage(); } },
    pageSetup: { label: 'Page Setup…', run: () => docPropsDialog() },
    toggleDyn: { label: 'Dynamic Guides', key: 'Alt+Shift+D', on: () => st.dynGuides, run: () => { st.dynGuides = !st.dynGuides; update(); } },
    reverseOrder: {
      label: 'Reverse Order', en: need(2), run: () => {
        const sel = new Set(st.sel), idx = [];
        D.shapes.forEach((z, i) => sel.has(z.id) && idx.push(i));
        const items = idx.map(i => D.shapes[i]).reverse(), a = D.shapes.slice();
        idx.forEach((i, k) => (a[i] = items[k]));
        commit({ shapes: a });
      },
    },
    frontMinusBack: { label: 'Front Minus Back', en: need(2), run: () => minusCmd(true) },
    backMinusFront: { label: 'Back Minus Front', en: need(2), run: () => minusCmd(false) },
    createBoundary: {
      label: 'Create Boundary', en: () => pathSel().some(z => z.closed), run: () => {
        const cl = pathSel().filter(z => z.closed);
        const add = cl.length > 1 ? (weld(cl) || { add: [] }).add : clones(cl).map(z => { const c = { ...z }; delete c.gid; delete c.link; return c; });
        if (!add.length) return msg('Create Boundary needs closed shapes.');
        commit({ shapes: [...D.shapes, ...add.map(z => ({ ...z, layer: cl[0].layer }))] }, add.map(z => z.id));
      },
    },
    convertCurves: {
      label: 'Convert to Curves', key: 'Ctrl+Q', en: () => selShapes().some(isDim), run: () => {
        const add = [], rm = [];
        for (const z of selShapes().filter(isDim)) { rm.push(z.id); for (const poly of segPolys(z)) add.push({ id: uid(), pts: poly.map(q => ({ x: q.x, y: q.y })), closed: false, line: 'bleed', color: '#808080', layer: z.layer }); }
        commit({ shapes: replaced(rm, add) }, add.map(z => z.id));
        msg('Dimension lines are now plain lines (Bleed type, grey), so they are not folded or cut.');
      },
    },
    convertOutline: {
      label: 'Convert Outline to Object', key: 'Ctrl+Shift+Q', en: () => pathSel().length, run: () => {
        const add = [], rm = [];
        for (const z of pathSel()) {
          const w = (z.pen || 0.25) / 2, out = contour([z], w, { join: 'miter' });
          if (z.closed) out.push(...contour([z], w, { inside: true, join: 'miter' }));
          if (!out.length) continue;
          const gid = 'c' + uid(), col = z.color || LINE_TYPES[z.line].color;
          rm.push(z.id); add.push(...out.map(o => ({ ...o, line: z.line, fill: col, color: col, layer: z.layer, gid })));
        }
        commit({ shapes: replaced(rm, add) }, add.map(z => z.id));
      },
    },
    objProps: { label: 'Object Properties', key: 'Alt+Enter', en: need(1), run: () => objPropsDialog() },
    objectManager: { label: 'Object Manager', run: () => openDock('objects') },
    clearEffect: { label: 'Clear Effect', en: () => selShapes().some(z => z.link), run: () => ungroupCmd('k') },
    textProps: { label: 'Text Properties', key: 'Ctrl+T', run: () => { if (!selShapes().some(isText)) setTool('text'); setTimeout(() => { const f = R('prop').querySelector('[data-p="font"]'); if (f) f.focus(); }); } },
    editText: { label: 'Edit Text…', key: 'Ctrl+Shift+T', en: () => selShapes().some(isText), run: () => editText(selShapes().find(isText)) },
    caseUpper: { label: 'UPPERCASE', en: () => selShapes().some(isText), run: () => caseCmd(t => t.toUpperCase()) },
    caseLower: { label: 'lowercase', en: () => selShapes().some(isText), run: () => caseCmd(t => t.toLowerCase()) },
    caseTitle: { label: 'Title Case', en: () => selShapes().some(isText), run: () => caseCmd(t => t.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase())) },
    textStats: { label: 'Text Statistics…', run: () => textStatsDialog() },
    options: { label: 'Options…', key: 'Ctrl+J', run: () => optionsDialog() },
    saveDefaults: { label: 'Save Settings as Default', run: () => { savePrefs(); msg('Settings saved as the default in this browser.'); } },
    newWindow: { label: 'New Window', run: () => window.open(location.href, '_blank') },
    refreshWindow: { label: 'Refresh Window', run: () => { last3d = null; propKey = ''; layersKey = ''; colsKey = ''; update(); } },
    tbStd: { label: 'Standard', on: () => st.ui.std, run: () => { st.ui.std = !st.ui.std; update(); } },
    tbProp: { label: 'Property Bar', on: () => st.ui.prop, run: () => { st.ui.prop = !st.ui.prop; update(); } },
    tbTools: { label: 'Toolbox', on: () => st.ui.tools, run: () => { st.ui.tools = !st.ui.tools; update(); } },
    tbStatus: { label: 'Status Bar', on: () => st.ui.status, run: () => { st.ui.status = !st.ui.status; update(); } },
    tbPalette: { label: 'Default Palette', on: () => st.ui.palette, run: () => { st.ui.palette = !st.ui.palette; update(); } },
    welcome: { label: 'Welcome Screen', run: () => welcomeDialog() },
    docEntry: { label: 'Drawing', on: () => true, run: () => {} },
    hints: { label: 'Hints', on: () => st.hints, run: () => { st.hints = !st.hints; propKey = ''; update(); } },
    quickStart: { label: 'Quick Start Guide…', run: () => infoDialog('Quick Start Guide', QUICK_START) },
    whatsNew: { label: "What's New?…", run: () => infoDialog("What's New in the Corel tab", WHATS_NEW) },
    about: { label: 'About Fold Lab Corel…', run: () => infoDialog('About', '<p>Fold Lab — Corel tab. A CorelDRAW X7-style dieline editor for Navratan Offset, built into Fold Lab.</p><p class="hint">Bitmap, table, barcode, PowerClip and lens functions are shown greyed out: Fold Lab works with vector dielines only.</p><p class="hint">Image Trace, Shape Builder, Pathfinder extras, EPS and PLT output follow ideas from VectorCraft by the ArtCraft team (MIT / Apache-2.0).</p>') },
  };
  for (const [id, label] of DOCKS) CMD['dock_' + id] = { label, on: () => root.querySelector(`[data-dock="${id}"]`).open, run: () => { const d = root.querySelector(`[data-dock="${id}"]`); if (d.open) d.open = false; else openDock(id); update(); } };
  for (const [m, label] of [['simple', 'Simple Wireframe'], ['wire', 'Wireframe'], ['draft', 'Draft'], ['normal', 'Normal'], ['enhanced', 'Enhanced']]) CMD['vm' + m[0].toUpperCase() + m.slice(1)] = { label, on: () => st.viewMode === m, run: () => { st.viewMode = m; update(); } };
  for (const t of LINE_ORDER) CMD['find_' + t] = { label: `Select all ${LINE_TYPES[t].label} lines`, run: () => { setTool('pick'); setSel(D.shapes.filter(z => isEditable(z) && isPath(z) && z.line === t).map(z => z.id)); update(); msg(`${st.sel.length} ${LINE_TYPES[t].label} line(s) selected.`); } };
  for (const [m, k] of [['Pos', 'F7'], ['Rot', 'F8'], ['Scale', 'F9'], ['Size', 'F10']]) CMD['tf' + m] = { label: { Pos: 'Position', Rot: 'Rotate', Scale: 'Scale and Mirror', Size: 'Size' }[m], key: 'Alt+' + k, run: () => { st.tf.mode = m === 'Pos' ? 'pos' : m.toLowerCase().slice(0, m === 'Rot' ? 3 : 10); renderTfFields(); openDock('transform'); update(); } };
  const REPEAT = new Set(['duplicate', 'clone', 'mirrorH', 'mirrorV', 'alignLeft', 'alignRight', 'alignTop', 'alignBottom', 'alignCx', 'alignCy', 'alignPage', 'toFront', 'toBack', 'forward', 'backward',
    'tfApply', 'srApply', 'ctApply', 'bleed3', 'flApply', 'weld', 'trim', 'intersect', 'convertOutline', 'group', 'combine', 'lockObj']);
  const LINE_CMDS = Object.fromEntries(LINE_ORDER.map(t => ['line_' + t, { label: LINE_TYPES[t].label, run: () => applyLine(t) }]));
  Object.assign(CMD, LINE_CMDS);
  const KEYMAP = Object.fromEntries(Object.entries(CMD).filter(([, c]) => c.key).map(([id, c]) => [c.key, id]));
  KEYMAP['Ctrl+Y'] = 'snapGrid'; KEYMAP.Backspace = 'delete';
  function run(id) {
    const c = CMD[id];
    if (!c || (c.en && !c.en())) return;
    closePop();
    if (REPEAT.has(id)) st.lastCmd = id;
    c.run();
    savePrefs();
  }
  function minusCmd(front) {
    const ss = selShapes(), order = ss.slice().sort((a, b) => D.shapes.indexOf(a) - D.shapes.indexOf(b));
    const target = front ? order[order.length - 1] : order[0], others = ss.filter(z => z.id !== target.id);
    const res = trim(target, others, false);
    if (!res) return msg('The other objects must be closed shapes.', 'err');
    commit({ shapes: replaced([...res.remove, ...others.map(z => z.id)], res.add) }, res.add.map(z => z.id));
  }
  function caseCmd(fn) { commit({ shapes: mapSel(z => (isText(z) ? { ...z, text: fn(z.text), tw: measure(fn(z.text), z.font) } : z)) }); }
  function applyLine(t) {
    st.lineType = t;
    const ids = selShapes().filter(isPath).map(s => s.id);
    if (ids.length) commit({ shapes: mapSel(s => ({ ...s, line: t }), ids) }); else update();
  }

  // ---------- popup menus (with submenus, like CorelDRAW) ----------
  let pops = [];
  function menuHTML(items) {
    return items.map((it, idx) => {
      if (it === '-') return '<hr>';
      if (it === 'recent') return recentCache.length ? recentCache.map(d => `<button class="cr-mi" data-open="${esc(d.id)}"><i></i><span>${esc(d.name)}</span><kbd>${new Date(d.savedAt).toLocaleDateString()}</kbd></button>`).join('') : '<button class="cr-mi" disabled><i></i><span>No saved drawings yet</span><kbd></kbd></button>';
      if (typeof it === 'object' && it.na) return `<button class="cr-mi na" disabled title="Not available in Fold Lab"><i></i><span>${esc(it.na)}</span><kbd>${esc(it.key)}</kbd></button>`;
      if (typeof it === 'object' && it.sub) return `<button class="cr-mi" data-sub="${idx}"><i></i><span>${esc(it.sub)}</span><kbd>▸</kbd></button>`;
      const c = CMD[it];
      if (!c) return '';
      const label = it === 'docEntry' ? `${D.name || 'Untitled'}${D.dirty ? ' *' : ''}` : c.label;
      const dis = c.en && !c.en(), on = c.on && c.on();
      return `<button class="cr-mi" data-cmd="${it}"${dis ? ' disabled' : ''}><i>${on ? (it === 'docEntry' || it.startsWith('vm') ? '●' : '✓') : ''}</i><span>${esc(label)}</span><kbd>${esc(c.key || '')}</kbd></button>`;
    }).join('');
  }
  function showMenu(x, y, items, level = 0, html) {
    while (pops.length > level) pops.pop().remove();
    const pop = document.createElement('div');
    pop.className = 'cr-pop';
    pop.innerHTML = html || menuHTML(items);
    root.appendChild(pop);
    const rr = root.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    let left = x - rr.left;
    if (level && left + pw > rr.width) left = Math.max(0, left - pw - (pops[level - 1] ? pops[level - 1].offsetWidth : 0) + 4);
    pop.style.left = Math.max(0, Math.min(left, rr.width - pw - 4)) + 'px';
    pop.style.top = Math.max(0, Math.min(y - rr.top, rr.height - ph - 4)) + 'px';
    pops.push(pop);
    if (items) pop.addEventListener('mouseover', e => {
      const b = e.target.closest('.cr-mi');
      if (!b) return;
      const lvl = pops.indexOf(pop);
      if (b.dataset.sub != null) {
        if (pops[lvl + 1] && pops[lvl + 1].dataset.from === b.dataset.sub) return;
        const r = b.getBoundingClientRect();
        showMenu(r.right - 3, r.top - 5, items[+b.dataset.sub].items, lvl + 1);
        pops[lvl + 1].dataset.from = b.dataset.sub;
      } else while (pops.length > lvl + 1) pops.pop().remove();
    });
  }
  const openPop = (x, y, ids, html) => showMenu(x, y, ids, 0, html);
  function closePop() { while (pops.length) pops.pop().remove(); menuOpen = null; root.querySelectorAll('.cr-mb.on').forEach(b => b.classList.remove('on')); }
  function contextItems() {
    if (!st.sel.length) return ['paste', 'selectAll', '-', 'zoomPage', 'zoomAll', '-', 'toggleGuides', 'snapObjects', '-', 'docProps'];
    return ['undo', '-', 'cut', 'copy', 'paste', 'delete', '-', SUB('Line type', ['line_cut', 'line_crease', 'line_perf', 'line_bleed']), '-', 'group', 'ungroup', 'combine', 'breakApart', '-',
      SUB('Order', ['toFront', 'toBack', 'forward', 'backward']), SUB('Shaping', ['weld', 'trim', 'intersect']), '-', 'lockObj', 'convertOutline', '-', 'objProps', 'zoomSel'];
  }
  function shortcutsHTML() {
    const rows = [['Pick tool', 'Space'], ['Shape tool', 'F10'], ['Freehand', 'F5'], ['Rectangle', 'F6'], ['Ellipse', 'F7'], ['Polygon', 'Y'], ['Text', 'F8'], ['Zoom / Pan / Eraser', 'Z / H / X'],
      ...Object.values(CMD).filter(c => c.key).map(c => [c.label, c.key]), ['Nudge / super / micro', 'Arrows / Shift / Ctrl'], ['Leave a copy while dragging', 'Right-click'], ['Constrain', 'Ctrl'], ['From centre', 'Shift']];
    return `<div class="cr-keys"><b>Keyboard shortcuts</b>${rows.map(([a, b]) => `<div><span>${esc(a)}</span><kbd>${esc(b)}</kbd></div>`).join('')}<p class="hint">Ctrl+N, Ctrl+W, Ctrl+PgUp/PgDn are kept by the browser — use the menus for those.</p></div>`;
  }
  root.querySelectorAll('.cr-mb').forEach(b => {
    const open = () => {
      const m = MENUS.find(x => x[0] === b.dataset.menu), r = b.getBoundingClientRect();
      showMenu(r.left, r.bottom, m[2], 0);
      menuOpen = m[0];
      b.classList.add('on');
    };
    b.addEventListener('click', e => { e.stopPropagation(); if (b.dataset.menu === 'file') refreshRecent().then(() => { if (menuOpen === 'file') { closePop(); open(); } }); if (menuOpen === b.dataset.menu) closePop(); else { closePop(); open(); } });
    b.addEventListener('mouseenter', () => { if (menuOpen && menuOpen !== b.dataset.menu) { closePop(); open(); } });
  });
  document.addEventListener('pointerdown', e => { if (pops.length && !pops.some(p => p.contains(e.target)) && !e.target.closest('.cr-mb')) closePop(); });

  // ---------- clicks + inputs ----------
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b) || b.disabled) return;
    if (b.dataset.cmd) return run(b.dataset.cmd);
    if (b.dataset.tool) { if (st.tool === b.dataset.tool) return; return setTool(b.dataset.tool); }
    if (b.dataset.line) return applyLine(b.dataset.line);
    if (b.dataset.col !== undefined) return applyColor('fill', b.dataset.col);
    if (b.dataset.open) { closePop(); return openDocById(b.dataset.open); }
    if (b.dataset.fold) { const v = +b.dataset.fold; R('p3dFold').value = v; R('p3dVal').textContent = v + '%'; if (prev3d) prev3d.setFold(v / 100); return; }
    if (b.dataset.tf) { st.tf.mode = b.dataset.tf; renderTfFields(); return renderDock(); }
    if (b.dataset.ct) { st.ct.dir = b.dataset.ct; return renderDock(); }
    if (b.dataset.dimmode) { st.dimMode = b.dataset.dimmode; return renderProp(true); }
    if (b.dataset.lay) return layerAction(b.dataset.lay, b.dataset.id);
  });
  root.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.k) {
      const path = el.dataset.k.split('.');
      const val = el.type === 'checkbox' ? el.checked : el.type === 'number' ? parseFloat(el.value) || 0 : el.value;
      if (path.length === 2) st[path[0]][path[1]] = val; else st[path[0]] = val;
      return;
    }
    if (el.dataset.p) return propChange(el.dataset.p, el);
    if (el.dataset.src) return commit({ shapes: D.shapes.map(s => (s.srcColor === el.dataset.src ? { ...s, line: el.value } : s)) });
    if (el.dataset.layname) { D.layers = D.layers.map(l => (l.id === el.dataset.layname ? { ...l, name: el.value || l.name } : l)); save(); layersKey = ''; renderDock(); }
  });
  R('zoomsel').onchange = e => {
    const v = e.target.value;
    e.target.value = '';
    if (v === 'page') zoomPage(); else if (v === 'all') zoomAll(); else if (v) setZoomPct(+v);
  };
  function layerAction(act, id) {
    const L = D.layers.map(l => ({ ...l })), l = L.find(x => x.id === id);
    if (!l) return;
    if (act === 'vis') { l.visible = !l.visible; setSel(st.sel.filter(sid => byId(sid).layer !== id)); }
    else if (act === 'lock') { l.locked = !l.locked; setSel(st.sel.filter(sid => byId(sid).layer !== id)); }
    else if (act === 'active') { D.active = id; save(); layersKey = ''; return update(); }
    else if (act === 'move') { if (!st.sel.length) return msg('Select objects to move to this layer.'); D.layers = L; return commit({ shapes: mapSel(s => ({ ...s, layer: id })) }); }
    D.layers = L; save(); layersKey = ''; update();
  }
  function propChange(name, el) {
    const v = parseFloat(el.value);
    const ss = selShapes(), b = selBox();
    switch (name) {
      case 'preset': if (PAGES[el.value]) { const [w, h] = PAGES[el.value]; D.page = D.page.w > D.page.h ? { w: h, h: w } : { w, h }; save(); update(); zoomPage(); } break;
      case 'pw': if (v > 0) { D.page = { ...D.page, w: v }; save(); update(); } break;
      case 'ph': if (v > 0) { D.page = { ...D.page, h: v }; save(); update(); } break;
      case 'nudge': if (v > 0) st.nudge = v; break;
      case 'dupx': st.dup.x = v || 0; break;
      case 'dupy': st.dup.y = v || 0; break;
      case 'grid': if (v > 0) { st.gridStep = v; renderCanvas(); } break;
      case 'radius': st.rectR = Math.max(0, v || 0); break;
      case 'sides': st.polySides = Math.max(3, Math.min(100, v | 0 || 5)); break;
      case 'eraser': st.eraserW = Math.max(0.1, v || 3); break;
      case 'smooth': st.freeSmooth = Math.max(0, Math.min(100, v || 0)); break;
      case 'flr': st.fl.r = Math.max(0, v || 0); break;
      case 'lock': st.lockRatio = el.checked; break;
      case 'outline': applyLine(el.value); break;
      case 'pen': commit({ shapes: mapSel(z => { if (!isPath(z)) return z; const c = { ...z }; if (v > 0) c.pen = v; else delete c.pen; return c; }) }); break;
      case 'font': st.font = el.value; if (ss.some(isText)) commit({ shapes: mapSel(z => (isText(z) ? { ...z, font: el.value, tw: measure(z.text, el.value) } : z)) }); break;
      case 'tsize': if (v > 0) { st.textSize = v; if (ss.some(isText)) commit({ shapes: mapSel(z => (isText(z) ? { ...z, size: (v * 25.4) / 72 } : z)) }); } break;
      default: {
        if (!ss.length || !Number.isFinite(v)) return renderProp(true);
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        if (name === 'x') commit({ shapes: mapSel(s => translateShape(s, v - cx, 0)) });
        else if (name === 'y') commit({ shapes: mapSel(s => translateShape(s, 0, cY(v) - cy)) });
        else if (name === 'w' || name === 'h') {
          if (v <= 0) return renderProp(true);
          let sx = name === 'w' ? (b.w ? v / b.w : 1) : 1, sy = name === 'h' ? (b.h ? v / b.h : 1) : 1;
          if (st.lockRatio) { if (name === 'w') sy = sx; else sx = sy; }
          if (name === 'w' && !b.w) return renderProp(true);
          if (name === 'h' && !b.h) return renderProp(true);
          commit({ shapes: mapSel(s => scaleShape(s, cx, cy, sx, sy)) });
        } else if (name === 'sx' || name === 'sy') {
          let sx = name === 'sx' ? v / 100 : 1, sy = name === 'sy' ? v / 100 : 1;
          if (st.lockRatio) { if (name === 'sx') sy = sx; else sx = sy; }
          if (sx && sy) commit({ shapes: mapSel(s => scaleShape(s, cx, cy, sx, sy)) });
        } else if (name === 'angle') { if (v) commit({ shapes: mapSel(s => rotateShape(s, cx, cy, -v)) }); }
      }
    }
  }

  // ---------- files ----------
  async function readFile(f) {
    if (!f) return;
    const n = f.name.toLowerCase();
    if (n.endsWith('.foldlab')) {
      try { const data = JSON.parse(await f.text()); if (data.foldlab !== 'corel') throw new Error('Not a Fold Lab drawing.'); return loadDocData(data, data.name || f.name.replace(/\.foldlab$/i, ''), null); }
      catch (e) { return msg(e.message, 'err'); }
    }
    if (/\.(png|jpe?g|bmp|gif|webp)$/.test(n) || /^image\/(png|jpeg|bmp|gif|webp)$/.test(f.type)) return traceDialog(f);
    if (n.endsWith('.cdr')) return msg("CorelDRAW .cdr files can't be opened in the browser. In CorelDRAW X7 use File → Publish to PDF (or Export → SVG / DXF) and import that file.", 'err');
    try {
      let list, extra = '';
      if (/\.(pdf|ai)$/.test(n) || f.type === 'application/pdf') {
        msg(`Reading ${f.name}…`);
        const { svg: text, pages, page, traced } = await pdfToDielineSVG(await f.arrayBuffer(), f.name);
        list = importSVG(text, D.active);
        if (traced) extra = ' Traced from a picture: check every line, not for making a die.';
        else if (pages > 1) extra = ` Only page ${page} of ${pages} was used.`;
      } else if (n.endsWith('.svg') || f.type === 'image/svg+xml') list = importSVG(await f.text(), D.active);
      else if (n.endsWith('.dxf')) list = importDXF(await f.text(), D.active);
      else if (/\.(plt|hpgl)$/.test(n)) {
        const penLine = Object.fromEntries(Object.entries(DEFAULT_PENS).filter(([, v]) => v).map(([k, v]) => [v, k]));
        list = parseHPGL(await f.text()).map(pl => ({ id: uid(), line: penLine[pl.pen] || 'cut', layer: D.active, pts: pl.pts, closed: false }));
      }
      else return msg(`${f.name}: please use a PDF, SVG, DXF or PLT file — or a PNG / JPG image to trace.`, 'err');
      if (!list.length) return msg(`No lines found in ${f.name}.`, 'err');
      const fresh = !D.shapes.length;
      let ns = normalize(list, 10);
      const b = bboxOf(ns);
      if (fresh) D.page = { w: Math.max(D.page.w, Math.ceil(b.w + 20)), h: Math.max(D.page.h, Math.ceil(b.h + 20)) };
      else { const dx = (D.page.w - b.w) / 2 - b.x, dy = (D.page.h - b.h) / 2 - b.y; ns = ns.map(s => translateShape(s, dx, dy)); }
      const gid = ns.length > 1 ? 'g' + uid() : null;
      if (gid) ns = ns.map(s => ({ ...s, gid }));
      D.name = f.name.replace(/\.[^.]+$/, '');
      R('fname').textContent = f.name;
      setTool('pick');
      commit({ shapes: [...D.shapes, ...ns] }, ns.map(s => s.id));
      msg(`${list.length} objects · ${b.w.toFixed(1)} × ${b.h.toFixed(1)} mm, imported as a group (Ctrl+U to ungroup). Check the size matches CorelDRAW.${extra}`);
      fresh ? zoomAll() : zoomTo(bboxOf(ns));
    } catch (e) { msg(e.message, 'err'); console.error(e); }
  }
  R('drop').onclick = () => R('file').click();
  R('file').onchange = () => { readFile(R('file').files[0]); R('file').value = ''; };
  ['dragenter', 'dragover'].forEach(t => root.addEventListener(t, e => { e.preventDefault(); e.stopPropagation(); R('drop').classList.add('over'); }));
  root.addEventListener('dragleave', e => { if (e.target === root) R('drop').classList.remove('over'); });
  root.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); R('drop').classList.remove('over'); readFile(e.dataTransfer.files[0]); });

  // ---------- keyboard ----------
  function keyName(e) {
    let k = e.key;
    if (k === ' ') k = 'Space';
    else if (k.length === 1) k = k.toUpperCase();
    else if (k === 'Del') k = 'Delete';
    return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey && k.length > 1 ? 'Shift+' : ''}${e.shiftKey && k.length === 1 && (e.ctrlKey || e.metaKey || e.altKey) ? 'Shift+' : ''}${k}`;
  }
  function onKey(e) {
    if (st.full) { e.preventDefault(); return closeFull(); }
    if (root.hidden || !R('modal').hidden) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const name = keyName(e);
    if (e.key === 'Escape') { closePop(); if (drag) return; if (st.draft) st.draft = null; else if (st.nodeSel.length) st.nodeSel = []; else setSel([]); st.freeStart = null; return update(); }
    if (e.key === 'Enter' && st.draft && st.draft.bez) { e.preventDefault(); return finishBezier(false); }
    if (name === 'Space') { e.preventDefault(); if (st.tool !== 'pick') { st.prevTool = st.tool; setTool('pick'); } else if (st.prevTool) setTool(st.prevTool); return; }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && name === 'M') { e.preventDefault(); return setTool('builder'); }
    if (TOOL_KEYS[name]) { e.preventDefault(); return setTool(TOOL_KEYS[name]); }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (arrows) {
      e.preventDefault();
      const step = st.nudge * (e.shiftKey ? 10 : e.ctrlKey ? 0.2 : 1), dx = arrows[0] * step, dy = arrows[1] * step;
      if (st.tool === 'shape' && st.nodeSel.length) {
        const byS = new Map();
        st.nodeSel.forEach(n => { if (!byS.has(n.id)) byS.set(n.id, []); byS.get(n.id).push(n.i); });
        return commit({ shapes: D.shapes.map(s => (byS.has(s.id) ? byS.get(s.id).reduce((r, i) => moveNode(r, i, { x: r.pts[i].x + dx, y: r.pts[i].y + dy }), s) : s)) });
      }
      if (st.sel.length) commit({ shapes: mapSel(s => translateShape(s, dx, dy)) });
      return;
    }
    if (st.tool === 'shape' && (e.key === '+' || e.key === '-') && !e.ctrlKey) { e.preventDefault(); return nodeCmd(e.key === '+' ? 'add' : 'delete'); }
    const id = KEYMAP[name];
    if (id) {
      if (/^[LRTBCEP]$/.test(name) && !st.sel.length) return;
      e.preventDefault();
      run(id);
    } else if (/^F\d+$/.test(e.key)) e.preventDefault();
  }
  window.addEventListener('keydown', onKey);

  // ---------- render: canvas ----------
  const dashAttr = (t, k) => (LINE_TYPES[t].dash ? ` stroke-dasharray="${LINE_TYPES[t].dash.map(v => r3(v * k * 2)).join(' ')}"` : '');
  function renderCanvas() {
    const v = st.view, k = K(), ss = selShapes(), LP = st.lightPage, AC = LP ? '#4d7c0f' : ACCENT, DC = LP ? '#6b7280' : DIM_COLOR;
    svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    const T = st.tool;
    svg.style.cursor = st.pickFrom ? 'copy' : drag && drag.mode === 'pan' ? 'grabbing' : T === 'hand' ? 'grab' : T === 'zoom' ? 'zoom-in' : T === 'pick' || T === 'shape' ? 'default' : 'crosshair';
    const o = [];
    const pg = D.page;
    if (st.showPage) o.push(`<rect x="${2.5 * k}" y="${2.5 * k}" width="${pg.w}" height="${pg.h}" fill="#000" opacity=".5"/>`);
    if (st.showPage) o.push(`<rect x="0" y="0" width="${pg.w}" height="${pg.h}" fill="${LP ? '#ffffff' : '#1d1d1d'}" stroke="${LP ? '#9a9a9a' : '#3c3c3c'}" stroke-width="${k}"/>`);
    if (st.showGrid) {
      const mg = st.gridStep * (v.w / st.gridStep > 400 ? 10 : 1), mi = mg / (v.w / mg > 80 ? 1 : 5);
      o.push(`<defs><pattern id="crGmi" width="${mi}" height="${mi}" patternUnits="userSpaceOnUse"><path d="M ${mi} 0 L 0 0 0 ${mi}" fill="none" stroke="${LP ? '#f0f0f0' : '#252525'}" stroke-width="${k}"/></pattern>` +
        `<pattern id="crG" width="${mg}" height="${mg}" patternUnits="userSpaceOnUse"><rect width="${mg}" height="${mg}" fill="url(#crGmi)"/><path d="M ${mg} 0 L 0 0 0 ${mg}" fill="none" stroke="${LP ? '#e2e2e2' : '#2e2e2e'}" stroke-width="${k}"/></pattern></defs>`);
      o.push(`<rect x="0" y="0" width="${pg.w}" height="${pg.h}" fill="url(#crG)"/>`);
    }
    if (st.showGuides) {
      D.guides.h.forEach(y => o.push(`<line x1="${v.x}" x2="${v.x + v.w}" y1="${y}" y2="${y}" stroke="${GUIDE}" stroke-width="${k}" stroke-dasharray="${4 * k} ${3 * k}"/>`));
      D.guides.v.forEach(x => o.push(`<line y1="${v.y}" y2="${v.y + v.h}" x1="${x}" x2="${x}" stroke="${GUIDE}" stroke-width="${k}" stroke-dasharray="${4 * k} ${3 * k}"/>`));
    }
    const selSet = new Set(st.sel);
    for (const s of D.shapes) {
      if (!isVisible(s)) continue;
      if (s.id === st.hideId) continue;
      if (selSet.has(s.id)) {
        if (isDim(s)) o.push(dimSVG(s, AC, 1.5 * k, 3));
        else if (isText(s)) o.push(`<polygon points="${textCorners(s).map(q => `${q.x},${q.y}`).join(' ')}" fill="${AC}" fill-opacity=".12" stroke="${AC}" stroke-width="${k}"/>`);
        else o.push(`<path d="${toD(s)}" fill="none" stroke="${AC}" stroke-opacity=".3" stroke-width="${6 * k}" stroke-linejoin="round"/>`);
      }
      if (isDim(s)) { if (!selSet.has(s.id)) o.push(dimSVG(s, DC, k, 3)); continue; }
      const locked = layerOf(s).locked || s.locked;
      if (isText(s)) { o.push(textSVG(s, s.fill || (LP ? '#111111' : '#eeeeee'), locked ? ' opacity=".55"' : '')); continue; }
      const VM = st.viewMode, wire = VM === 'wire' || VM === 'simple';
      o.push(`<path d="${toD(s)}" fill="${!wire && s.fill && s.closed ? s.fill : 'none'}" stroke="${wire ? (LP ? '#000' : '#ddd') : s.color || (LINE_TYPES[s.line] ? LINE_TYPES[s.line].color : '#888')}" stroke-width="${VM === 'enhanced' ? Math.max(s.pen || 0, 1.4 * k) : k}"${VM === 'simple' ? '' : dashAttr(s.line, k)} stroke-linejoin="round"${locked ? ' opacity=".55"' : ''}/>`);
    }
    if (T === 'vsd' && st.vsdHover && !drag) {
      const h = st.vsdHover, res = virtualSegmentDelete(h.shape, st.hover, D.shapes.filter(isVisible));
      o.push(`<path d="${toD(h.shape)}" fill="none" stroke="#ff4d4d" stroke-width="${3 * k}" stroke-opacity=".9"/>`);
      for (const r of res) o.push(`<path d="${toD(r)}" fill="none" stroke="${LINE_TYPES[r.line].color}" stroke-width="${3.2 * k}"/>`);
    }
    // pick: bbox handles
    const b = ss.length ? bboxOf(ss) : null;
    if (T === 'pick' && b && !(drag && ['move', 'scale', 'rotate'].includes(drag.mode) && drag.moved)) {
      const hs = 3.5 * k;
      o.push(`<rect x="${b.x - 5 * k}" y="${b.y - 5 * k}" width="${b.w + 10 * k}" height="${b.h + 10 * k}" fill="none" stroke="#777" stroke-width="${k}" stroke-dasharray="${2 * k} ${2 * k}"/>`);
      for (const h of handlePoints(b)) {
        if (st.rotateMode) o.push(`<path d="M ${h.x - h.hx * 0 - 4 * k} ${h.y} A ${4 * k} ${4 * k} 0 1 1 ${h.x} ${h.y + 4 * k}" fill="none" stroke="${AC}" stroke-width="${1.6 * k}"/><circle cx="${h.x}" cy="${h.y + 4 * k}" r="${1.4 * k}" fill="${AC}"/>`);
        else o.push(`<rect x="${h.x - hs}" y="${h.y - hs}" width="${2 * hs}" height="${2 * hs}" fill="#111" stroke="${AC}" stroke-width="${k}"/>`);
      }
      if (st.rotateMode) { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; o.push(`<circle cx="${cx}" cy="${cy}" r="${4 * k}" fill="none" stroke="${AC}" stroke-width="${k}"/><path d="M ${cx - 6 * k} ${cy} H ${cx + 6 * k} M ${cx} ${cy - 6 * k} V ${cy + 6 * k}" stroke="${AC}" stroke-width="${k}"/>`); }
    }
    // shape tool: nodes + handles
    if (T === 'shape') {
      const hs = 3.2 * k;
      for (const s of ss) {
        if (!isPath(s)) continue;
        const n = s.pts.length;
        for (const ns of st.nodeSel.filter(x => x.id === s.id)) {
          const nd = s.pts[ns.i];
          if (!nd) continue;
          const pi = s.closed ? (ns.i - 1 + n) % n : ns.i - 1, ni = s.closed ? (ns.i + 1) % n : ns.i + 1;
          const hl = (a, c) => o.push(`<line x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="#5aa9ff" stroke-width="${k}"/><circle cx="${c.x}" cy="${c.y}" r="${2.8 * k}" fill="#5aa9ff"/>`);
          if (nd.in) hl(nd, nd.in);
          if (nd.out) hl(nd, nd.out);
          if (s.pts[pi] && s.pts[pi].out) hl(s.pts[pi], s.pts[pi].out);
          if (s.pts[ni] && s.pts[ni].in) hl(s.pts[ni], s.pts[ni].in);
        }
        s.pts.forEach((q, i) => {
          const on = nodeIsSel(s.id, i), r = (i === 0 ? 1.35 : 1) * hs;
          o.push(`<rect x="${q.x - r}" y="${q.y - r}" width="${2 * r}" height="${2 * r}" fill="${on ? ACCENT : '#111'}" stroke="${AC}" stroke-width="${k}"${q.type === 'smooth' || q.type === 'symmetric' ? ` rx="${r}"` : ''}/>`);
        });
      }
    }
    // drafts
    const lt = st.lineType, col = LINE_TYPES[lt].color, dr = st.draft;
    const pv = (d, extra = '') => o.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${1.4 * k}"${dashAttr(lt, k)}${extra}/>`);
    if (dr) {
      if (dr.free) pv('M' + dr.free.map(q => `${q.x} ${q.y}`).join('L'));
      if (dr.line) pv(`M${dr.line[0].x} ${dr.line[0].y}L${dr.line[1].x} ${dr.line[1].y}`);
      if (dr.knife) o.push(`<line x1="${dr.knife[0].x}" y1="${dr.knife[0].y}" x2="${dr.knife[1].x}" y2="${dr.knife[1].y}" stroke="#ff4d4d" stroke-width="${1.2 * k}" stroke-dasharray="${5 * k} ${3 * k}"/>`);
      if (dr.knifeA && st.hover) o.push(`<line x1="${dr.knifeA.x}" y1="${dr.knifeA.y}" x2="${(st.hoverSnap || st.hover).x}" y2="${(st.hoverSnap || st.hover).y}" stroke="#ff4d4d" stroke-width="${1.2 * k}" stroke-dasharray="${5 * k} ${3 * k}"/>`);
      if (dr.erase) o.push(`<path d="M${dr.erase.map(q => `${q.x} ${q.y}`).join('L')}" fill="none" stroke="#ff4d4d" stroke-opacity=".35" stroke-width="${st.eraserW}" stroke-linecap="round" stroke-linejoin="round"/>`);
      if (dr.box) {
        const bb = dr.box;
        if (dr.kind === 'ellipse') pv(toD({ pts: ellipseNodes(bb.x + bb.w / 2, bb.y + bb.h / 2, bb.w / 2, bb.h / 2), closed: true }));
        else if (dr.kind === 'polygon') { let pts = polygonNodes(0, 0, 1, 1, Math.max(3, st.polySides | 0)); const pb = bboxOf([{ pts }]); pts = pts.map(q => ({ x: bb.x + ((q.x - pb.x) / pb.w) * bb.w, y: bb.y + ((q.y - pb.y) / pb.h) * bb.h })); pv(toD({ pts, closed: true })); }
        else pv(toD(st.rectR > 0 ? filletShape({ pts: rectNodes(bb.x, bb.y, bb.w, bb.h), closed: true }, null, st.rectR) : { pts: rectNodes(bb.x, bb.y, bb.w, bb.h), closed: true }));
      }
      if (dr.bez) {
        const nodes = dr.bez;
        if (nodes.length > 1) pv(toD({ pts: nodes, closed: false }));
        const last = nodes[nodes.length - 1], hv = st.hoverSnap || st.hover;
        if (hv && !drag) o.push(`<path d="M${last.x} ${last.y}${last.out ? `C${last.out.x} ${last.out.y} ${hv.x} ${hv.y} ${hv.x} ${hv.y}` : `L${hv.x} ${hv.y}`}" fill="none" stroke="${col}" stroke-opacity=".55" stroke-width="${k}" stroke-dasharray="${3 * k} ${3 * k}"/>`);
        nodes.forEach((q, i) => {
          o.push(`<rect x="${q.x - 3 * k}" y="${q.y - 3 * k}" width="${6 * k}" height="${6 * k}" fill="${i === 0 ? ACCENT : '#111'}" stroke="${AC}" stroke-width="${k}"/>`);
          if (q.out) o.push(`<line x1="${q.in.x}" y1="${q.in.y}" x2="${q.out.x}" y2="${q.out.y}" stroke="#5aa9ff" stroke-width="${k}"/>`);
        });
      }
      if (dr.dim) {
        const hv = st.hoverSnap || st.hover;
        if (hv) {
          const dm = dr.dim.b ? { kind: 'dim', mode: st.dimMode, a: dr.dim.a, b: dr.dim.b, o: st.hover } : { kind: 'dim', mode: 'aligned', a: dr.dim.a, b: hv, o: dr.dim.a };
          o.push(dimSVG(dm, AC, k, 3));
        }
      }
      if (dr.guide) {
        const g = dr.guide;
        o.push(g.axis === 'h' ? `<line x1="${v.x}" x2="${v.x + v.w}" y1="${g.val}" y2="${g.val}" stroke="${GUIDE}" stroke-width="${1.4 * k}"/>` : `<line y1="${v.y}" y2="${v.y + v.h}" x1="${g.val}" x2="${g.val}" stroke="${GUIDE}" stroke-width="${1.4 * k}"/>`);
      }
    }
    if (st.freeStart && st.hover && T === 'freehand') { const hv = st.hoverSnap || st.hover; pv(`M${st.freeStart.x} ${st.freeStart.y}L${hv.x} ${hv.y}`, ' stroke-opacity=".6"'); }
    if (T === 'builder') {
      const fd = f => f.rings.map(r => 'M' + r.map(q => `${q.x} ${q.y}`).join('L') + 'Z').join('');
      if (st.builderHover && !(st.builderPick || []).includes(st.builderHover)) o.push(`<path d="${fd(st.builderHover)}" fill="${AC}" fill-opacity=".14" fill-rule="evenodd" stroke="${AC}" stroke-width="${k}" stroke-dasharray="${3 * k} ${2 * k}"/>`);
      for (const f of st.builderPick || []) o.push(`<path d="${fd(f)}" fill="${drag && drag.alt ? '#ff4d4d' : AC}" fill-opacity=".32" fill-rule="evenodd"/>`);
    }
    if (T === 'eraser' && st.hover) o.push(`<circle cx="${st.hover.x}" cy="${st.hover.y}" r="${st.eraserW / 2}" fill="none" stroke="#ff4d4d" stroke-width="${k}"/>`);
    if (st.marquee) {
      const m = st.marquee;
      o.push(`<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" fill="${AC}" fill-opacity=".06" stroke="${AC}" stroke-width="${k}" stroke-dasharray="${3 * k} ${2 * k}"/>`);
    }
    for (const l of [...(st.alignLines || []), ...((st.hoverSnap && st.hoverSnap.lines) || [])]) o.push(`<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" stroke="${ALIGN}" stroke-width="${k}" stroke-dasharray="${4 * k} ${3 * k}"/>`);
    const hs = st.hoverSnap;
    if (hs && hs.kind && hs.kind !== 'align') {
      o.push(`<rect x="${hs.x - 4 * k}" y="${hs.y - 4 * k}" width="${8 * k}" height="${8 * k}" fill="none" stroke="${GUIDE}" stroke-width="${1.2 * k}"/>`);
      o.push(`<text x="${hs.x + 7 * k}" y="${hs.y - 6 * k}" font-size="${11 * k}" fill="${GUIDE}" font-family="system-ui, sans-serif">${hs.kind}</text>`);
    }
    svg.innerHTML = o.join('');
    R('empty').hidden = !!(D.shapes.length || st.draft || drag);
    drawRulers();
    renderStatus();
  }

  function drawRulers() {
    root.querySelector('.cr-stage').classList.toggle('norulers', !st.showRulers);
    if (!st.showRulers || !st.W) return;
    const k = K(), v = st.view, dpr = window.devicePixelRatio || 1, ppm = 1 / k;
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const major = steps.find(s => s * ppm >= 60) || 5000;
    const minor = major / (major * ppm / 10 >= 5 ? 10 : major * ppm / 5 >= 5 ? 5 : 2);
    const draw = (c, len, horiz) => {
      const W = horiz ? len : 20, H = horiz ? 20 : len;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
      const g = c.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#161616'; g.fillRect(0, 0, W, H);
      g.strokeStyle = '#555'; g.fillStyle = '#9a9a9a'; g.font = '10px system-ui, sans-serif'; g.lineWidth = 1;
      const w0 = horiz ? v.x : v.y, w1 = horiz ? v.x + v.w : v.y + v.h;
      g.beginPath();
      for (let m = Math.floor(w0 / minor) * minor; m <= w1; m += minor) {
        const sp = Math.round((m - w0) * ppm) + 0.5, isMaj = Math.abs(m / major - Math.round(m / major)) < 1e-6, half = !isMaj && Math.abs((m * 2) / major - Math.round((m * 2) / major)) < 1e-6;
        const tl = isMaj ? 20 : half ? 8 : 4;
        if (horiz) { g.moveTo(sp, 20); g.lineTo(sp, 20 - tl); } else { g.moveTo(20, sp); g.lineTo(20 - tl, sp); }
        if (isMaj) {
          const label = fmt(horiz ? m : D.page.h - m, 2);
          if (horiz) g.fillText(label, sp + 3, 10);
          else { g.save(); g.translate(10, sp + 3); g.rotate(-Math.PI / 2); g.fillText(label, 0, 0); g.restore(); }
        }
      }
      g.stroke();
      if (st.hover) {
        const sp = ((horiz ? st.hover.x : st.hover.y) - w0) * ppm;
        g.strokeStyle = ACCENT; g.beginPath();
        if (horiz) { g.moveTo(sp, 0); g.lineTo(sp, 20); } else { g.moveTo(0, sp); g.lineTo(20, sp); }
        g.stroke();
      }
    };
    draw(R('rx'), st.W, true);
    draw(R('ry'), st.H, false);
  }

  // ---------- render: property bar ----------
  const inp = (name, label, w = 64, extra = '') => `<label class="cr-pf">${label}<input data-p="${name}" type="number" step="any" style="width:${w}px"${extra}></label>`;
  const btn = (cmd, text, title) => `<button class="cr-pb" data-cmd="${cmd}" title="${esc(title || CMD[cmd].label)}${CMD[cmd].key ? ` (${CMD[cmd].key})` : ''}">${text}</button>`;
  const sep = '<i class="cr-psep"></i>';
  function propContext() {
    const ss = selShapes();
    if (st.tool === 'pick') return ss.length ? (ss.length === 1 && isText(ss[0]) ? 'pick-text' : ss.length > 1 ? 'pick-multi' : 'pick-one') : 'pick-none';
    return st.tool;
  }
  function renderProp(force) {
    const ctx = propContext();
    const el = R('prop');
    if (force || ctx !== propKey) {
      propKey = ctx;
      let h = '';
      if (ctx === 'pick-none') {
        h = `<label class="cr-pf">Page<select data-p="preset"><option value="">Custom</option>${Object.keys(PAGES).map(p => `<option>${p}</option>`).join('')}</select></label>${inp('pw', 'W', 62)}${inp('ph', 'H', 62)}` +
          `${btn('portrait', '▯')}${btn('landscape', '▭')}${btn('pageFit', 'Fit page', 'Resize the page to the drawing')}${sep}<span class="cr-pf">Units <b>mm</b></span>${inp('nudge', 'Nudge', 52)}${sep}${inp('dupx', 'Dup X', 48)}${inp('dupy', 'Y', 48)}${sep}` +
          `<span class="cr-pf">Snap to</span>${btn('snapGrid', 'Grid')}${btn('snapGuides', 'Guides')}${btn('snapObjects', 'Objects')}${btn('snapPage', 'Page')}${inp('grid', 'Grid', 46)}`;
      } else if (ctx === 'pick-one' || ctx === 'pick-multi' || ctx === 'pick-text') {
        h = `${inp('x', 'X', 70)}${inp('y', 'Y', 70)}${sep}${inp('w', 'W', 70)}${inp('h', 'H', 70)}${sep}${inp('sx', '', 50)}<span class="cr-pf">%</span>${inp('sy', '', 50)}<span class="cr-pf">%</span>` +
          `<label class="cr-pf" title="Lock ratio"><input type="checkbox" data-p="lock">🔒</label>${sep}${inp('angle', '↺', 52)}<span class="cr-pf">°</span>${btn('mirrorH', '⇋')}${btn('mirrorV', '⇵')}${sep}` +
          (ctx === 'pick-text' ? `<label class="cr-pf">Font<select data-p="font">${FONTS.map(f => `<option>${f}</option>`).join('')}</select></label>${inp('tsize', 'Size', 48)}<span class="cr-pf">pt</span>${sep}` :
          `<label class="cr-pf">Outline<select data-p="outline">${LINE_ORDER.map(t => `<option value="${t}">${LINE_TYPES[t].label}</option>`).join('')}</select></label><label class="cr-pf">Width<select data-p="pen"><option value="">—</option>${PENS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>${sep}`) +
          `${btn('group', 'Group')}${btn('ungroup', 'Ungroup')}${btn('combine', 'Combine')}${btn('breakApart', 'Break')}${sep}${btn('toFront', 'Front')}${btn('toBack', 'Back')}` +
          (ctx === 'pick-multi' ? `${sep}${btn('weld', 'Weld')}${btn('trim', 'Trim')}${btn('intersect', 'Intersect')}` : '');
      } else if (ctx === 'shape') {
        h = `${btn('nAdd', '+ Node')}${btn('nDel', '− Node')}${sep}${btn('nJoin', 'Join')}${btn('nBreak', 'Break')}${sep}${btn('nLine', 'To line')}${btn('nCurve', 'To curve')}${sep}` +
          `${btn('nCusp', 'Cusp')}${btn('nSmooth', 'Smooth')}${btn('nSym', 'Symmetric')}${sep}${btn('nRev', 'Reverse')}${btn('nClose', 'Close')}${btn('nAll', 'All nodes')}${sep}` +
          `${inp('flr', 'Fillet r', 46)}${btn('flApply', 'Fillet')}`;
      } else if (ctx === 'rect') h = `${inp('radius', 'Corner radius', 56)}<span class="cr-pf">mm</span>`;
      else if (ctx === 'polygon') h = `${inp('sides', 'Points or sides', 46, ' min="3" step="1"')}`;
      else if (ctx === 'freehand') h = `${inp('smooth', 'Freehand smoothing', 50, ' min="0" max="100" step="1"')}`;
      else if (ctx === 'eraser') h = `${inp('eraser', 'Eraser thickness', 52)}<span class="cr-pf">mm</span>`;
      else if (ctx === 'dim') h = `<span class="cr-pf">Dimension</span><div class="seg">${[['aligned', 'Parallel'], ['h', 'Horizontal'], ['v', 'Vertical']].map(([m, l]) => `<button data-dimmode="${m}"${st.dimMode === m ? ' class="on"' : ''}>${l}</button>`).join('')}</div>`;
      else if (ctx === 'text') h = `<label class="cr-pf">Font<select data-p="font">${FONTS.map(f => `<option>${f}</option>`).join('')}</select></label>${inp('tsize', 'Size', 48)}<span class="cr-pf">pt</span>`;
      else if (ctx === 'zoom') h = `${btn('zoomIn', 'Zoom in')}${btn('zoomOut', 'Zoom out')}${btn('zoomSel', 'Selected')}${btn('zoomAll', 'All objects')}${btn('zoomPage', 'Page')}${btn('zoom100', '100%')}`;
      h += `<span class="cr-phint">${st.hints ? esc(TOOL_HINTS[st.tool] || '') : ''}</span>`;
      el.innerHTML = h;
    }
    // values
    const set = (name, val) => { const x = el.querySelector(`[data-p="${name}"]`); if (x && document.activeElement !== x) { if (x.type === 'checkbox') x.checked = !!val; else x.value = val; } };
    el.querySelectorAll('[data-cmd]').forEach(b => { const c = CMD[b.dataset.cmd]; b.disabled = !!(c.en && !c.en()); b.classList.toggle('on', !!(c.on && c.on())); });
    if (ctx === 'pick-none') {
      set('pw', fmt(D.page.w)); set('ph', fmt(D.page.h)); set('nudge', st.nudge); set('dupx', st.dup.x); set('dupy', st.dup.y); set('grid', st.gridStep);
      const pr = Object.entries(PAGES).find(([, [w, h]]) => (Math.abs(w - D.page.w) < 0.05 && Math.abs(h - D.page.h) < 0.05) || (Math.abs(h - D.page.w) < 0.05 && Math.abs(w - D.page.h) < 0.05));
      set('preset', pr ? pr[0] : '');
    } else if (ctx === 'pick-one' || ctx === 'pick-multi' || ctx === 'pick-text') {
      const b = selBox();
      if (b) { set('x', fmt(b.x + b.w / 2, 3)); set('y', fmt(cY(b.y + b.h / 2), 3)); set('w', fmt(b.w, 3)); set('h', fmt(b.h, 3)); }
      set('sx', 100); set('sy', 100); set('angle', 0); set('lock', st.lockRatio);
      const ps = selShapes().filter(isPath), ls = [...new Set(ps.map(s => s.line))], pens = [...new Set(ps.map(s => s.pen || 0))];
      set('outline', ls.length === 1 ? ls[0] : '');
      set('pen', pens.length === 1 ? String(pens[0]) : '');
      const t0 = selShapes().find(isText);
      if (t0) { set('font', t0.font || 'Arial'); set('tsize', fmt((t0.size * 72) / 25.4, 1)); }
    } else if (ctx === 'shape') set('flr', st.fl.r);
    else if (ctx === 'rect') set('radius', st.rectR);
    else if (ctx === 'polygon') set('sides', st.polySides);
    else if (ctx === 'freehand') set('smooth', st.freeSmooth);
    else if (ctx === 'eraser') set('eraser', st.eraserW);
    else if (ctx === 'text') { set('font', st.font); set('tsize', st.textSize); }
  }

  // ---------- render: dockers ----------
  function renderTfFields() {
    const t = st.tf, f = (k, l) => `<label>${l}<input type="number" step="any" data-k="tf.${k}" value="${t[k]}"></label>`;
    let h = '';
    if (t.mode === 'pos') h = `<div class="grid3 two">${f('x', 'H mm')}${f('y', 'V mm')}</div><label class="lbl2"><input type="checkbox" data-k="tf.rel"${t.rel ? ' checked' : ''}> Relative position</label>`;
    else if (t.mode === 'rot') h = `<div class="grid3 two">${f('angle', 'Angle °')}</div><div class="hint">Positive = anticlockwise, around the selection centre.</div>`;
    else if (t.mode === 'scale') h = `<div class="grid3 two">${f('sx', 'H %')}${f('sy', 'V %')}</div><label class="lbl2"><input type="checkbox" data-k="tf.mh"${t.mh ? ' checked' : ''}> Mirror horizontally</label><br><label class="lbl2"><input type="checkbox" data-k="tf.mv"${t.mv ? ' checked' : ''}> Mirror vertically</label>`;
    else { const b = selBox(); if (b) { t.w = r3(b.w); t.h = r3(b.h); } h = `<div class="grid3 two">${f('w', 'W mm')}${f('h', 'H mm')}</div>`; }
    R('tfFields').innerHTML = h;
  }
  function renderDock() {
    root.querySelectorAll('[data-tf]').forEach(b => b.classList.toggle('on', b.dataset.tf === st.tf.mode));
    root.querySelectorAll('[data-ct]').forEach(b => b.classList.toggle('on', b.dataset.ct === st.ct.dir));
    root.querySelectorAll('.cr-dock [data-k]').forEach(el => {
      if (document.activeElement === el) return;
      const path = el.dataset.k.split('.'), val = path.length === 2 ? st[path[0]][path[1]] : st[path[0]];
      if (el.type === 'checkbox') el.checked = !!val; else el.value = val;
    });
    root.querySelectorAll('.cr-dock [data-cmd]').forEach(b => { const c = CMD[b.dataset.cmd]; b.disabled = !!(c.en && !c.en()); });
    // layers
    const counts = new Map();
    D.shapes.forEach(s => counts.set(s.layer, (counts.get(s.layer) || 0) + 1));
    const lk = JSON.stringify([D.layers, D.active, [...counts]]);
    if (lk !== layersKey) {
      layersKey = lk;
      R('layers').innerHTML = D.layers.slice().reverse().map(l => `<div class="cr-layer${l.id === D.active ? ' act' : ''}">` +
        `<button class="cr-lb" data-lay="active" data-id="${l.id}" title="Make active">${l.id === D.active ? '●' : '○'}</button>` +
        `<button class="cr-lb" data-lay="vis" data-id="${l.id}" title="Show / hide">${l.visible ? '👁' : '—'}</button>` +
        `<button class="cr-lb" data-lay="lock" data-id="${l.id}" title="Lock / unlock">${l.locked ? '🔒' : '🔓'}</button>` +
        `<input class="cr-lname" data-layname="${l.id}" value="${esc(l.name)}"><small>${counts.get(l.id) || 0}</small>` +
        `<button class="cr-lb" data-lay="move" data-id="${l.id}" title="Move selection to this layer">→</button></div>`).join('');
    }
    // imported colours
    const cols = new Map();
    for (const s of D.shapes) if (s.srcColor && !isDim(s)) { const c = cols.get(s.srcColor) || { n: 0, line: s.line }; c.n++; cols.set(s.srcColor, c); }
    const ck = [...cols].map(([c, v]) => `${c}:${v.n}:${v.line}`).join('|');
    if (ck !== colsKey) {
      colsKey = ck;
      R('colsWrap').hidden = !cols.size;
      R('cols').innerHTML = [...cols].map(([c, v]) => {
        const layer = c.startsWith('layer:');
        return `<div class="color">${layer ? '<small class="cr-layer-tag">layer</small>' : `<i class="cr-dot" style="background:${esc(c)}"></i>`}<div class="meta"><div>${esc(layer ? c.slice(6) : c)}</div><div>${v.n} path${v.n === 1 ? '' : 's'}</div></div>` +
          `<select data-src="${esc(c)}">${LINE_ORDER.map(t => `<option value="${t}"${t === v.line ? ' selected' : ''}>${LINE_TYPES[t].label}</option>`).join('')}</select></div>`;
      }).join('');
    }
    // info
    const by = Object.fromEntries(LINE_ORDER.map(t => [t, { n: 0, len: 0 }]));
    for (const s of D.shapes) if (isPath(s) && isVisible(s) && by[s.line]) { by[s.line].n++; by[s.line].len += shapeLen(s); }
    const all = bboxOf(D.shapes.filter(s => isVisible(s) && isPath(s)));
    R('stats').innerHTML = LINE_ORDER.map(t => `<span style="color:${LINE_TYPES[t].color}">●</span> ${LINE_TYPES[t].label} (${by[t].n}): <b>${(by[t].len / 1000).toFixed(3)} m</b>`).join('<br>') +
      (all ? `<br>Drawing: <b>${all.w.toFixed(1)} × ${all.h.toFixed(1)} mm</b>` : '') + `<br>Page: ${fmt(D.page.w)} × ${fmt(D.page.h)} mm`;
  }

  // ---------- render: status bar ----------
  function selInfo() {
    const ss = selShapes();
    if (!ss.length) return st.tool === 'pick' ? `${D.shapes.length} objects · ${D.layers.find(l => l.id === D.active)?.name || ''} active` : '';
    const layers = [...new Set(ss.map(s => layerOf(s).name))], on = layers.length > 1 ? 'Multiple Layers' : layers[0];
    if (st.tool === 'shape' && st.nodeSel.length) {
      const n = st.nodeSel[0], s = byId(n.id), q = s && s.pts[n.i];
      const tot = pathSel().reduce((a, z) => a + z.pts.length, 0);
      if (st.nodeSel.length === 1 && q) {
        const g = n.i < segCount(s) ? segAt(s, n.i) : null;
        return `Selected node: ${n.i + 1} of ${s.pts.length} · ${q.type === 'smooth' ? 'Smooth' : q.type === 'symmetric' ? 'Symmetrical' : 'Cusp'}${g ? ` · ${g.curve ? 'Curve' : 'Line'}` : ''} · X ${fmt(q.x)} Y ${fmt(cY(q.y))}`;
      }
      return `${st.nodeSel.length} of ${tot} nodes selected`;
    }
    const us = unitsOf(ss);
    if (us.length === 1 && us[0].shapes.length > 1) return `${us[0].key[0] === 'c' ? 'Combined curve' : us[0].key[0] === 'k' ? 'Live contour group' : 'Group'} of ${us[0].shapes.length} objects on ${on}`;
    if (ss.length === 1) {
      const s = ss[0];
      if (isDim(s)) return `Dimension ${dimGeom(s).len.toFixed(2)} mm on ${on}`;
      if (isText(s)) return `Text “${s.text}” on ${on} · ${s.font || 'Arial'} ${fmt((s.size * 72) / 25.4, 1)} pt${s.locked ? ' · locked' : ''}`;
      return `Curve on ${on} · ${s.pts.length} nodes · ${s.closed ? 'Closed' : 'Open'} · ${LINE_TYPES[s.line].label}`;
    }
    return `${ss.length} objects selected on ${on}`;
  }
  function renderStatus() {
    const h = st.hover;
    R('pos').textContent = h ? `( ${fmt(h.x, 3)} , ${fmt(cY(h.y), 3)} ) mm` : '';
    R('info').textContent = st.info || selInfo();
    const ps = selShapes().filter(isPath);
    const lines = [...new Set(ps.map(s => s.line))];
    const len = ps.reduce((a, s) => a + shapeLen(s), 0), f0 = ps[0];
    const sw = c => (c ? `<i style="background:${c}"></i>` : '<i class="none"></i>');
    R('lineinfo').innerHTML = ps.length ? `${lines.map(t => `<i style="background:${LINE_TYPES[t].color}"></i>${LINE_TYPES[t].label}`).join(' ')} · ${fmt(len, 1)} mm · Fill ${sw(f0.fill)} Outline ${sw(f0.color || LINE_TYPES[f0.line].color)}${f0.pen ? fmt(f0.pen) + ' mm' : 'Hairline'}` : `<i style="background:${LINE_TYPES[st.lineType].color}"></i>New lines: ${LINE_TYPES[st.lineType].label}`;
  }

  function update() {
    root.querySelector('.cr-std').hidden = !st.ui.std; R('prop').hidden = !st.ui.prop; root.querySelector('.cr-toolbox').hidden = !st.ui.tools;
    root.querySelector('.cr-status').hidden = !st.ui.status; root.querySelector('.cr-pal').hidden = !st.ui.palette;
    updateTitle();
    schedule3d();
    root.querySelectorAll('.cr-std [data-cmd]').forEach(b => { const c = CMD[b.dataset.cmd]; b.disabled = !!(c.en && !c.en()); b.classList.toggle('on', !!(c.on && c.on())); });
    root.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === st.tool));
    root.querySelectorAll('.cr-sw').forEach(b => b.classList.toggle('on', b.dataset.line === st.lineType));
    renderCanvas();
    renderProp();
    renderDock();
  }

  // dock open/closed memory
  let docks = {};
  try { docks = JSON.parse(localStorage.getItem(DOCK_KEY) || '{}'); } catch { docks = {}; }
  root.querySelectorAll('.cr-d').forEach(d => {
    if (docks[d.dataset.dock] != null) d.open = docks[d.dataset.dock];
    d.addEventListener('toggle', () => { docks[d.dataset.dock] = d.open; try { localStorage.setItem(DOCK_KEY, JSON.stringify(docks)); } catch { /* storage off */ } });
  });
  // ---------- files: save / open ----------
  const docData = () => ({ shapes: D.shapes, layers: D.layers, guides: D.guides, page: D.page, active: D.active });
  function updateTitle() { R('fname').textContent = `${D.name || 'Untitled'}${D.dirty ? ' *' : ''}${D.docId ? '' : D.shapes.length ? ' (not saved)' : ''}`; }
  function modal(html) { const m = R('modal'); m.innerHTML = `<div class="cr-dlg">${html}</div>`; m.hidden = false; return m; }
  const closeModal = () => { R('modal').hidden = true; R('modal').innerHTML = ''; };
  function askName(title, def) {
    return new Promise(res => {
      const m = modal(`<b>${esc(title)}</b><label class="field lbl2">Drawing name<input class="cr-in" data-r="nm" value="${esc(def)}"></label><div class="row"><button class="btn primary" data-ok>Save</button><button class="btn" data-no>Cancel</button></div>`);
      const inpEl = m.querySelector('[data-r="nm"]');
      const done = v => { closeModal(); res(v); };
      m.querySelector('[data-ok]').onclick = () => done(inpEl.value.trim() || def);
      m.querySelector('[data-no]').onclick = () => done(null);
      inpEl.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') done(inpEl.value.trim() || def); if (e.key === 'Escape') done(null); };
      setTimeout(() => { inpEl.focus(); inpEl.select(); });
    });
  }
  async function saveDocCmd(as) {
    let name = D.name || 'dieline';
    if (as || !D.docId) { const n = await askName(as ? 'Save As' : 'Save drawing', name); if (n == null) return; name = n; if (as) D.docId = null; }
    try {
      const vis = D.shapes.filter(isVisible);
      const item = await saveDoc({ id: D.docId || undefined, name, data: docData(), thumb: vis.length ? buildSVG(vis, { title: name }) : '' });
      Object.assign(D, { docId: item.id, name, dirty: false });
      save(); refreshRecent(); update();
      msg(`Saved “${name}” in this browser (File → Open).`);
    } catch (e) { msg('Could not save: ' + e.message, 'err'); }
  }
  function loadDocData(data, name, id) {
    pushUndo(snapDoc());
    Object.assign(D, { shapes: data.shapes || [], layers: data.layers && data.layers.length ? data.layers : blankDoc().layers, guides: data.guides || { h: [], v: [] }, page: data.page || D.page, active: data.active || 'L1', name, docId: id, dirty: false });
    if (!D.layers.some(l => l.id === D.active)) D.active = D.layers[0].id;
    setSel([]); setTool('pick'); save(); update(); zoomAll(); closeModal();
    msg(`Opened “${name}”.`);
  }
  async function openDocById(id) {
    try { const d = await getDoc(id); if (d) loadDocData(d.data, d.name, d.id); } catch (e) { msg('Could not open: ' + e.message, 'err'); }
  }
  async function openDialog() {
    let docs = [];
    try { docs = await listDocs(); } catch { /* storage off */ }
    const m = modal(`<div class="cr-dlg-h"><b>Open drawing</b><button class="btn" data-no>Close</button></div>` +
      `<div class="cr-docs">${docs.length ? docs.map(d => `<div class="cr-doc"><div class="cr-thumb">${d.thumb ? `<img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.thumb)}">` : ''}</div>` +
        `<div class="meta"><div>${esc(d.name)}</div><div>${new Date(d.savedAt).toLocaleString()}</div></div><button class="btn primary" data-o="${esc(d.id)}">Open</button><button class="btn" data-del="${esc(d.id)}" title="Delete">✕</button></div>`).join('') : '<div class="hint">No saved drawings yet. Use File → Save.</div>'}</div>` +
      `<div class="row"><button class="btn" data-file>Open from file (.foldlab)…</button></div>`);
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelector('[data-file]').onclick = () => { closeModal(); R('file').click(); };
    m.querySelectorAll('[data-o]').forEach(b => (b.onclick = () => openDocById(b.dataset.o)));
    m.querySelectorAll('[data-del]').forEach(b => (b.onclick = async () => {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Delete?'; return; }
      await deleteDoc(b.dataset.del);
      if (D.docId === b.dataset.del) D.docId = null;
      refreshRecent(); openDialog();
    }));
  }
  R('modal').addEventListener('pointerdown', e => { if (e.target === R('modal')) closeModal(); });
  // like CorelDRAW: Enter in a field hands the keyboard back to the drawing; buttons never keep focus
  root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.cr-prop input, .cr-dock input') && !e.target.closest('.cr-modal')) setTimeout(() => e.target.blur()); });
  root.addEventListener('mousedown', e => { if (e.target.closest('.cr-pal button, .cr-tool, .cr-sbtn, .cr-pb, .cr-mb, .cr-mi, .cr-lb')) e.preventDefault(); });

  // ---------- dialogs ----------
  function infoDialog(title, html) {
    const m = modal(`<div class="cr-dlg-h"><b>${esc(title)}</b><button class="btn" data-no>Close</button></div><div class="cr-info">${html}</div>`);
    m.querySelector('[data-no]').onclick = closeModal;
  }
  function ruleLines() {
    const by = Object.fromEntries(LINE_ORDER.map(t => [t, { n: 0, len: 0 }]));
    for (const z of D.shapes) if (isPath(z) && isVisible(z) && by[z.line]) { by[z.line].n++; by[z.line].len += shapeLen(z); }
    return LINE_ORDER.map(t => `<span style="color:${LINE_TYPES[t].color}">●</span> ${LINE_TYPES[t].label}: ${by[t].n} lines, <b>${(by[t].len / 1000).toFixed(3)} m</b>`).join('<br>');
  }
  function docPropsDialog() {
    const m = modal(`<div class="cr-dlg-h"><b>Document Properties</b><button class="btn" data-no>Close</button></div>
      <div class="grid3"><label>Title<input class="cr-in" data-f="name" value="${esc(D.name || '')}"></label><label>Page width mm<input class="cr-in" type="number" step="any" data-f="w" value="${fmt(D.page.w)}"></label><label>Page height mm<input class="cr-in" type="number" step="any" data-f="h" value="${fmt(D.page.h)}"></label></div>
      <div class="mk-info">${D.shapes.length} objects · ${D.layers.length} layer(s) · ${D.shapes.filter(isText).length} text · ${D.guides.h.length + D.guides.v.length} guidelines<br>${D.docId ? (D.dirty ? 'Saved, with unsaved changes' : 'Saved') : 'Not saved yet'}<br>${ruleLines()}</div>
      <div class="row"><button class="btn primary" data-ok>OK</button></div>`);
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelector('[data-ok]').onclick = () => {
      const v = k => m.querySelector(`[data-f="${k}"]`).value, w = parseFloat(v('w')), h = parseFloat(v('h'));
      if (w > 0 && h > 0) D.page = { w, h };
      D.name = v('name').trim() || D.name; D.dirty = true;
      save(); closeModal(); update();
    };
  }
  function optionsDialog() {
    const chk = (k, l) => `<label class="lbl2"><input type="checkbox" data-o="${k}"${st[k] ? ' checked' : ''}> ${l}</label><br>`;
    const m = modal(`<div class="cr-dlg-h"><b>Options</b><button class="btn" data-no>Cancel</button></div>
      <div class="grid3"><label>Nudge mm<input class="cr-in" type="number" step="any" data-n="nudge" value="${st.nudge}"></label><label>Duplicate X mm<input class="cr-in" type="number" step="any" data-n="dupx" value="${st.dup.x}"></label><label>Duplicate Y mm<input class="cr-in" type="number" step="any" data-n="dupy" value="${st.dup.y}"></label>
      <label>Grid mm<input class="cr-in" type="number" step="any" data-n="gridStep" value="${st.gridStep}"></label><label>Text size pt<input class="cr-in" type="number" step="any" data-n="textSize" value="${st.textSize}"></label><label>Font<select data-n="font">${FONTS.map(f => `<option${f === st.font ? ' selected' : ''}>${f}</option>`).join('')}</select></label></div>
      <div style="margin-top:10px">${chk('lightPage', 'White page')}${chk('alignGuides', 'Alignment guides')}${chk('dynGuides', 'Dynamic guides')}${chk('hints', 'Show hints in the property bar')}${chk('welcomeAtStart', 'Show the Welcome screen when the Corel tab opens')}</div>
      <p class="hint">Units: millimetres. Shift + arrow = 10 × nudge, Ctrl + arrow = 0.2 × nudge.</p>
      <div class="row"><button class="btn primary" data-ok>OK</button></div>`);
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelector('[data-ok]').onclick = () => {
      const n = k => m.querySelector(`[data-n="${k}"]`).value;
      if (+n('nudge') > 0) st.nudge = +n('nudge');
      st.dup = { x: +n('dupx') || 0, y: +n('dupy') || 0 };
      if (+n('gridStep') > 0) st.gridStep = +n('gridStep');
      if (+n('textSize') > 0) st.textSize = +n('textSize');
      st.font = n('font');
      m.querySelectorAll('[data-o]').forEach(c => (st[c.dataset.o] = c.checked));
      savePrefs(); closeModal(); propKey = ''; update();
    };
  }
  function welcomeDialog() {
    const m = modal(`<div class="cr-welcome"><h2>Get Started</h2>
      <div class="cr-wl"><button class="cr-wbig" data-w="new">New Document</button><button class="cr-wbig" data-w="open">Open…</button><button class="cr-wbig" data-w="import">Import a CorelDRAW PDF / SVG / DXF…</button></div>
      <div class="cr-sub">Open Recent</div><div class="cr-wl">${recentCache.length ? recentCache.map(d => `<button class="cr-wrec" data-o="${esc(d.id)}">${esc(d.name)} <small>${new Date(d.savedAt).toLocaleDateString()}</small></button>`).join('') : '<span class="hint">Nothing saved yet.</span>'}</div>
      <div class="row"><button class="btn" data-w="news">What's New</button><button class="btn" data-w="guide">Quick Start Guide</button><button class="btn" data-no>Close</button></div>
      <label class="lbl2"><input type="checkbox" data-w="always"${st.welcomeAtStart ? ' checked' : ''}> Always show the Welcome screen at launch</label></div>`);
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelector('[data-w="always"]').onchange = e => { st.welcomeAtStart = e.target.checked; savePrefs(); };
    m.querySelectorAll('[data-o]').forEach(b => (b.onclick = () => openDocById(b.dataset.o)));
    m.querySelectorAll('button[data-w]').forEach(b => (b.onclick = () => {
      closeModal();
      ({ new: () => CMD.new.run(), open: () => openDialog(), import: () => R('file').click(), news: () => CMD.whatsNew.run(), guide: () => CMD.quickStart.run() })[b.dataset.w]();
    }));
  }
  function textStatsDialog() {
    const ts = D.shapes.filter(isText), all = ts.map(z => z.text).join(' ');
    infoDialog('Text Statistics', `<p>${ts.length} text object(s) · ${all.replace(/\s/g, '').length} characters · ${all.trim() ? all.trim().split(/\s+/).length : 0} words<br>Fonts: ${[...new Set(ts.map(z => z.font || 'Arial'))].map(esc).join(', ') || '—'}</p>`);
  }
  function findReplaceDialog(replace) {
    const m = modal(`<div class="cr-dlg-h"><b>${replace ? 'Replace Text' : 'Find Text'}</b><button class="btn" data-no>Close</button></div>
      <label class="field lbl2">Find<input class="cr-in" data-f="a"></label>${replace ? '<label class="field lbl2">Replace with<input class="cr-in" data-f="b"></label>' : ''}
      <div class="row"><button class="btn primary" data-ok>${replace ? 'Replace All' : 'Find All'}</button></div><div class="hint" data-f="res"></div>`);
    const q = k => m.querySelector(`[data-f="${k}"]`);
    m.querySelector('[data-no]').onclick = closeModal;
    q('a').onkeydown = e => e.stopPropagation();
    if (replace) q('b').onkeydown = e => e.stopPropagation();
    setTimeout(() => q('a').focus());
    m.querySelector('[data-ok]').onclick = () => {
      const a = q('a').value;
      if (!a) return;
      const hits = D.shapes.filter(z => isText(z) && isEditable(z) && z.text.toLowerCase().includes(a.toLowerCase()));
      if (!replace) { setTool('pick'); setSel(hits.map(z => z.id)); update(); q('res').textContent = `${hits.length} found and selected.`; return; }
      const b = q('b').value, re = new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ids = new Set(hits.map(z => z.id));
      commit({ shapes: D.shapes.map(z => (ids.has(z.id) ? { ...z, text: z.text.replace(re, b), tw: measure(z.text.replace(re, b), z.font) } : z)) });
      q('res').textContent = `Replaced in ${hits.length} text object(s).`;
    };
  }
  function undoManagerDialog() {
    const n = undoStack.length;
    const m = modal(`<div class="cr-dlg-h"><b>Undo Manager</b><button class="btn" data-no>Close</button></div>
      <div class="cr-docs">${n ? Array.from({ length: n }, (_, i) => `<div class="cr-doc"><div class="meta"><div>Step ${i + 1}</div><div>${n - i} step(s) back</div></div><button class="btn" data-u="${n - i}">Undo to here</button></div>`).join('') : '<div class="hint">Nothing to undo.</div>'}</div>
      <p class="hint">${redoStack.length} step(s) can be redone.</p>`);
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelectorAll('[data-u]').forEach(b => (b.onclick = () => { for (let i = 0; i < +b.dataset.u; i++) undo(); closeModal(); }));
  }
  function objPropsDialog() {
    const ss = selShapes(), z0 = ss[0], ps = ss.filter(isPath), t0 = ss.find(isText);
    const m = modal(`<div class="cr-dlg-h"><b>Object Properties</b><button class="btn" data-no>Close</button></div>
      <div class="hint">${ss.length} object(s) selected</div>
      ${ps.length ? `<div class="grid3"><label>Line type<select data-f="line">${LINE_ORDER.map(t => `<option value="${t}"${t === ps[0].line ? ' selected' : ''}>${LINE_TYPES[t].label}</option>`).join('')}</select></label>
      <label>Outline width<select data-f="pen">${PENS.map(([v, l]) => `<option value="${v}"${v === (ps[0].pen || 0) ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Outline colour<input type="color" data-f="color" value="${(ps[0].color || LINE_TYPES[ps[0].line].color).toLowerCase()}"></label></div>
      <label class="lbl2"><input type="checkbox" data-f="typeCol"${ps[0].color ? '' : ' checked'}> Use the line-type colour</label>` : ''}
      <div class="grid3"><label>Fill<input type="color" data-f="fill" value="${((z0 && z0.fill) || '#ffffff').toLowerCase()}"></label></div>
      <label class="lbl2"><input type="checkbox" data-f="nofill"${z0 && z0.fill ? '' : ' checked'}> No fill</label>
      ${t0 ? `<label class="field lbl2">Text<input class="cr-in" data-f="text" value="${esc(t0.text)}"></label>` : ''}
      <div class="row"><button class="btn primary" data-ok>Apply</button></div>`);
    const q = k => m.querySelector(`[data-f="${k}"]`);
    m.querySelector('[data-no]').onclick = closeModal;
    m.querySelectorAll('input.cr-in').forEach(i => (i.onkeydown = e => e.stopPropagation()));
    m.querySelector('[data-ok]').onclick = () => {
      commit({ shapes: mapSel(z => {
        const c = { ...z };
        if (isPath(z) && q('line')) {
          c.line = q('line').value;
          if (+q('pen').value > 0) c.pen = +q('pen').value; else delete c.pen;
          if (q('typeCol').checked) delete c.color; else c.color = q('color').value.toUpperCase();
        }
        if (isText(z) || (isPath(z) && z.closed)) { if (q('nofill').checked) delete c.fill; else c.fill = q('fill').value.toUpperCase(); }
        if (isText(z) && q('text') && q('text').value.trim() && z.id === t0.id) { c.text = q('text').value; c.tw = measure(c.text, c.font); }
        return c;
      }) });
      closeModal();
    };
  }

  // ---------- print / PDF / full-screen preview ----------
  function pageSVG(list, box) {
    const P = box || { x: 0, y: 0, w: D.page.w, h: D.page.h };
    const body = list.map(z => (isDim(z) ? dimSVG(z, '#808080', 0.2, 3) : isText(z) ? textSVG(z, z.fill || '#000000')
      : `<path d="${toD(z)}" fill="${z.fill && z.closed ? z.fill : 'none'}" stroke="${z.color || LINE_TYPES[z.line].color}" stroke-width="${z.pen || 0.25}"${LINE_TYPES[z.line].dash ? ` stroke-dasharray="${LINE_TYPES[z.line].dash.join(' ')}"` : ''}/>`)).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${r3(P.w)}mm" height="${r3(P.h)}mm" viewBox="${r3(P.x)} ${r3(P.y)} ${r3(P.w)} ${r3(P.h)}"><rect x="${P.x}" y="${P.y}" width="${P.w}" height="${P.h}" fill="#fff"/>${body}</svg>`;
  }
  function printPage() {
    const w = window.open('', '_blank');
    if (!w) return msg('Allow pop-ups for this site to print.', 'err');
    w.document.write(`<!DOCTYPE html><html><head><title>${esc(D.name || 'dieline')}</title><style>@page{size:${D.page.w}mm ${D.page.h}mm;margin:0}html,body{margin:0}svg{display:block}</style></head><body>${pageSVG(visibleShapes())}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  }
  async function publishPDF(ext = 'pdf') {
    try {
      msg('Making the PDF…');
      const { PDFDocument, rgb, StandardFonts, degrees } = await import('pdf-lib');
      const doc = await PDFDocument.create(), K2 = 72 / 25.4;
      doc.setTitle(D.name || 'dieline'); doc.setProducer('Fold Lab'); doc.setCreator('Fold Lab Corel tab');
      const page = doc.addPage([D.page.w * K2, D.page.h * K2]), H = page.getHeight();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const col = hex => { const n = parseInt((hex || '#000000').slice(1), 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
      const text = (t, x, y, size, color, ang) => { try { page.drawText(String(t), { x: x * K2, y: H - y * K2, size: size * K2, font, color, rotate: degrees(-(ang || 0)) }); } catch { /* character not in the PDF font */ } };
      for (const z of visibleShapes()) {
        if (isText(z)) { text(z.text, z.x, z.y, z.size, col(z.fill || '#000000'), z.angle); continue; }
        if (isDim(z)) {
          const g = dimGeom(z);
          page.drawSvgPath(segPolys(z).map(pl => 'M' + pl.map(q => `${r3(q.x)} ${r3(q.y)}`).join('L')).join(''), { x: 0, y: H, scale: K2, borderColor: col('#808080'), borderWidth: 0.2 });
          text(`${g.len.toFixed(1)} mm`, g.mid.x, g.mid.y - 1, 3, col('#808080'), g.ang);
          continue;
        }
        const lt = LINE_TYPES[z.line];
        page.drawSvgPath(toD(z), { x: 0, y: H, scale: K2, borderColor: col(z.color || lt.color), borderWidth: z.pen || 0.25, ...(lt.dash ? { borderDashArray: lt.dash } : {}), ...(z.fill && z.closed ? { color: col(z.fill) } : {}) });
      }
      download(new Blob([await doc.save()], { type: ext === 'ai' ? 'application/illustrator' : 'application/pdf' }), `${exportName()}.${ext}`);
      msg(ext === 'ai' ? 'AI file ready (PDF-compatible, the way Illustrator saves it): opens in Illustrator and CorelDRAW X7.' : 'PDF ready (page size, mm accurate).');
    } catch (e) { msg('Could not make the PDF: ' + e.message, 'err'); console.error(e); }
  }
  function fullPreview(selOnly) {
    const list = selOnly ? selShapes() : visibleShapes();
    const b = selOnly ? bboxOf(list) : null, box = b ? { x: b.x - 5, y: b.y - 5, w: b.w + 10, h: b.h + 10 } : null;
    const ov = document.createElement('div');
    ov.className = 'cr-full';
    ov.innerHTML = pageSVG(list, box) + '<div class="cr-full-hint">Full-screen preview · click or press any key to close</div>';
    ov.querySelector('svg').removeAttribute('width'); ov.querySelector('svg').removeAttribute('height');
    ov.onclick = closeFull;
    document.body.appendChild(ov);
    st.full = ov;
  }
  function closeFull() { if (st.full) { st.full.remove(); st.full = null; } }

  // ---------- text editing ----------
  const mctx = document.createElement('canvas').getContext('2d');
  const measure = (t, font) => { mctx.font = `100px "${font || 'Arial'}", sans-serif`; return mctx.measureText(String(t)).width / 100; };
  let textAt = null;
  function editText(s, at) {
    const ed = R('texted'), k = K(), pos = s ? { x: s.x, y: s.y } : at;
    const pt2 = svg.createSVGPoint(); pt2.x = pos.x; pt2.y = pos.y;
    const c = pt2.matrixTransform(svg.getScreenCTM()), wr = wrap.getBoundingClientRect();
    const px = Math.max(10, (s ? s.size : (st.textSize * 25.4) / 72) / k);
    Object.assign(ed.style, { left: `${c.x - wr.left}px`, top: `${c.y - wr.top - px * 1.05}px`, fontSize: `${px}px`, fontFamily: `"${s ? s.font || 'Arial' : st.font}", sans-serif`, width: `${Math.max(160, ((s && s.tw) || 0.6 * 6) * px + 60)}px` });
    ed.value = s ? s.text : '';
    ed.hidden = false;
    st.editing = s ? s.id : '__new'; st.hideId = s ? s.id : null; textAt = pos;
    renderCanvas();
    setTimeout(() => { ed.focus(); ed.select(); });
  }
  function finishText(ok) {
    const ed = R('texted');
    if (ed.hidden) return;
    ed.hidden = true;
    const id = st.editing, txt = ed.value.replace(/\s+$/, '');
    st.editing = null; st.hideId = null;
    if (!ok) return update();
    if (id === '__new') {
      if (txt.trim()) addShapes([{ kind: 'text', x: textAt.x, y: textAt.y, text: txt, size: (st.textSize * 25.4) / 72, angle: 0, font: st.font, tw: measure(txt, st.font) }]);
      else update();
      return;
    }
    const s0 = byId(id);
    if (!s0) return update();
    if (!txt.trim()) return commit({ shapes: D.shapes.filter(z => z.id !== id) }, []);
    if (txt === s0.text) return update();
    commit({ shapes: D.shapes.map(z => (z.id === id ? { ...z, text: txt, tw: measure(txt, z.font) } : z)) });
  }
  R('texted').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finishText(true); } else if (e.key === 'Escape') { e.preventDefault(); finishText(false); } });
  R('texted').addEventListener('input', e => { const el = e.target; el.style.width = `${Math.max(160, measure(el.value, st.font) * parseFloat(el.style.fontSize) + 60)}px`; });
  R('texted').addEventListener('blur', () => finishText(true));

  // ---------- palette: left = fill, right = outline ----------
  function applyColor(kind, col) {
    const ss = selShapes();
    if (!ss.length) return msg('Select objects first, then click a colour (left = fill, right = outline).');
    commit({ shapes: mapSel(z => {
      const c = { ...z };
      if (kind === 'fill') { if (!(isText(z) || (isPath(z) && z.closed))) return z; if (col) c.fill = col; else delete c.fill; }
      else { if (!isPath(z)) return z; if (col) c.color = col; else delete c.color; }
      return c;
    }) });
  }
  root.querySelector('.cr-pal').addEventListener('contextmenu', e => {
    e.preventDefault();
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.line) applyLine(b.dataset.line); else if (b.dataset.col !== undefined) applyColor('outline', b.dataset.col);
  });

  // ---------- live 3D preview ----------
  let prev3d = null, t3d = 0, last3d = null;
  const p3dOpen = () => root.querySelector('[data-dock="preview"]').open && !root.hidden;
  function schedule3d() { clearTimeout(t3d); t3d = setTimeout(run3d, 250); }
  function run3d() {
    if (!p3dOpen() || drag) return;
    const key = [D.shapes, D.layers];
    if (last3d && last3d[0] === key[0] && last3d[1] === key[1]) return;
    last3d = key;
    const paths = D.shapes.filter(z => isVisible(z) && isPath(z));
    try {
      if (!prev3d) prev3d = createPreview(R('p3d'));
      R('p3dMsg').textContent = prev3d.update(paths.length ? buildSVG(paths, { dims: false, texts: false, typeColors: true }) : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10mm" height="10mm"></svg>');
      if (!paths.length) R('p3dMsg').textContent = 'Draw or import a dieline to see the box fold.';
    } catch (e) { R('p3dMsg').textContent = e.message; console.error(e); }
  }
  R('p3dFold').addEventListener('input', e => { R('p3dVal').textContent = e.target.value + '%'; if (prev3d) prev3d.setFold(e.target.value / 100); });
  root.querySelector('[data-dock="preview"]').addEventListener('toggle', () => { last3d = null; schedule3d(); });

  root.querySelectorAll('.cr-sbtn[data-cmd]').forEach(b => { const c = CMD[b.dataset.cmd]; b.title = `${c.label}${c.key ? ` (${c.key})` : ''}`; });
  renderTfFields();
  update();
  if (st.welcomeAtStart) setTimeout(welcomeDialog, 300);
  return {
    refresh: () => { if (st.W && !fitted) { fitted = true; D.shapes.length ? zoomAll() : zoomPage(); } last3d = null; update(); },
    debug: () => ({ D, st }),
  };
}
