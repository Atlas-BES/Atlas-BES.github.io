#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════════════
   build-tentacle-font.mjs — ATLAS custom display typefaces, from scratch.

   Generates two genuine TrueType (sfnt) fonts with zero dependencies
   (Node 24 built-ins only):

     'Tentacle Void'  — ornate display face. Letters are drawn as tapered
                        tentacle ribbons: thick at the root, curling tips,
                        sucker/eye rings punched through the arms.
     'Tentacle Sigil' — restrained monogram / small-caps variant of the same
                        skeletons: no suckers, halved curls, lighter weight,
                        a–z rendered as scaled capitals.

   Output (relative to repo root):
     assets/fonts/tentacle-void.ttf    sfnt v1.0, glyf outlines, cmap fmt 4
     assets/fonts/tentacle-void.woff   WOFF 1.0 wrapper (zlib deflate)
     assets/fonts/tentacle-sigil.ttf
     assets/fonts/tentacle-sigil.woff

   Usage:
     node tools/build-tentacle-font.mjs             # build + verify
     node tools/build-tentacle-font.mjs --report    # build + verify + per-glyph metrics
     node tools/build-tentacle-font.mjs --verify    # verify existing files only

   Verification re-parses the bytes that were written to disk: table offsets,
   checksums, checkSumAdjustment, loca/glyf contour structure, per-glyph
   bboxes, hmtx advances, hhea aggregates, every cmap mapping, name records,
   the WOFF wrapper (inflate + compare against the sfnt) and the sidebearing
   invariant that guarantees neighbours cannot collide. Any failure exits 1.

   Everything is deterministic: fixed head.created/modified stamps, no
   randomness, stable glyph order, deflate output is byte-stable.

   ── Design box ────────────────────────────────────────────────────────
   unitsPerEm 1000, baseline 0, cap height 700, x-height 470, ascending
   lowercase +780, descender -226, uppercase accents to +885,
   hhea ascender 900 / descender -260. Ink starts at x=46 in every glyph;
   the advance is ink + 68 (caps) or + 54 (lowercase), so no two glyphs can
   touch. All outlines are simple (non-composite) clockwise-wound contours.

   ── How a glyph is made ────────────────────────────────────────────────
   A glyph is a list of *path specs* (see the glyph tables in section 4):

     stroke : a tentacle. Control points are interpolated with a centripetal
              Catmull-Rom spline; a point flagged [x, y, 1] is a hard corner
              and splits the spline. The centreline is then offset by a
              width profile (w0 → w1, optional belly) to become a closed
              ribbon contour. Optional curlStart/curlEnd append a spiral
              arc that tapers to a point. Optional suckers punch a ring
              (filled bulb + counter-clockwise eye) through the arm.
     arc    : an elliptical arc used directly as a centreline (no spline).
     ring   : two concentric ellipses → outer (CW) + counter hole (CCW).
     dot    : a filled disc, optionally with a counter hole (an eye).

   Winding follows the TrueType convention in a y-up space: outer contours
   clockwise (negative signed area), holes counter-clockwise.
   ══════════════════════════════════════════════════════════════════════════ */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT_DIR = join(ROOT, 'assets', 'fonts');

/* ── Design constants ─────────────────────────────────────────────────── */
const UPM = 1000;
const CAP = 700;    // cap height
const XH = 470;     // x-height
const MIN_LSB = 46;      // every glyph is pushed right until its ink starts here
const RSB_DEFAULT = 68;  // right sidebearing (cap)
const RSB_LOWER = 54;    // right sidebearing (lowercase)

// Vertical font metrics
const HHEA_ASC = 900, HHEA_DESC = -260, HHEA_GAP = 0;
const TYPO_ASC = 800, TYPO_DESC = -240, TYPO_GAP = 56;
const WIN_ASC = 900, WIN_DESC = 260;

const CREATED_SECS = 1704067200; // 2024-01-01T00:00:00Z (fixed → reproducible)

/* ══════════════════════════════════════════════════════════════════════════
   1. Geometry
   ══════════════════════════════════════════════════════════════════════════ */

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

/** Sample an ellipse arc. Angles in degrees, y-up. */
function sampleEllipse(cx, cy, rx, ry, a0, a1, steps) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const a = lerp(a0, a1, i / steps) * DEG;
    out.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return out;
}

/** Arc step count that keeps chord error invisible at display sizes. */
function ellipseSteps(rx, ry, a0, a1) {
  const sweep = Math.abs(a1 - a0) * DEG;
  const r = Math.max(rx, ry);
  return clamp(Math.ceil((sweep * r) / 26), 6, 48);
}

/** Distance helper for centripetal parameterisation. */
function knot(a, b) {
  return Math.max(Math.pow(Math.hypot(b.x - a.x, b.y - a.y), 0.5), 1e-4);
}

/** One centripetal Catmull-Rom evaluation (interpolates p1→p2). */
function crPoint(p0, p1, p2, p3, t) {
  const t0 = 0;
  const t1 = t0 + knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const tt = lerp(t1, t2, t);
  const mix = (a, b, ta, tb) => {
    const f = tb - ta === 0 ? 0 : (tt - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  };
  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

/** Spline one run of control points (no interior hard corners). */
function splineRun(pts) {
  const n = pts.length;
  if (n === 1) return [{ x: pts[0].x, y: pts[0].y }];
  if (n === 2) {
    // straight segment, sampled so the width profile still has samples
    const len = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const steps = clamp(Math.ceil(len / 24), 1, 40);
    const out = [];
    for (let i = 0; i <= steps; i++) {
      out.push({ x: lerp(pts[0].x, pts[1].x, i / steps), y: lerp(pts[0].y, pts[1].y, i / steps) });
    }
    return out;
  }
  // mirror-pad the endpoints so the curve starts/ends on the outer points
  const head = { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y };
  const tail = {
    x: 2 * pts[n - 1].x - pts[n - 2].x,
    y: 2 * pts[n - 1].y - pts[n - 2].y,
  };
  const P = [head, ...pts, tail];
  const out = [];
  for (let i = 0; i + 3 < P.length; i++) {
    const seg = Math.hypot(P[i + 2].x - P[i + 1].x, P[i + 2].y - P[i + 1].y);
    const steps = clamp(Math.ceil(seg / 22), 2, 30);
    for (let s = 0; s < steps; s++) {
      out.push(crPoint(P[i], P[i + 1], P[i + 2], P[i + 3], s / steps));
    }
  }
  out.push({ x: pts[n - 1].x, y: pts[n - 1].y });
  return out;
}

/** Spline an entire control list, honouring hard corners flagged [x, y, 1]. */
function spline(pts) {
  const chunks = [];
  let cur = [];
  for (const p of pts) {
    cur.push(p);
    if (p[2]) {
      chunks.push(cur);
      cur = [p];
    }
  }
  if (cur.length > 1) chunks.push(cur);
  if (!chunks.length) chunks.push(pts);
  const out = [];
  for (const chunk of chunks) {
    const run = splineRun(chunk);
    for (const p of run) {
      const last = out[out.length - 1];
      if (last && Math.hypot(last.x - p.x, last.y - p.y) < 0.25) continue;
      out.push(p);
    }
  }
  return out;
}

function cumulative(pts) {
  const acc = [0];
  for (let i = 1; i < pts.length; i++) {
    acc.push(acc[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  return acc;
}

/** Point + tangent angle at arc-length fraction t of a sampled centreline. */
function sampleAt(pts, acc, t) {
  const total = acc[acc.length - 1] || 1;
  const target = clamp(t, 0, 1) * total;
  let i = 1;
  while (i < acc.length - 1 && acc[i] < target) i++;
  const seg = acc[i] - acc[i - 1] || 1;
  const f = (target - acc[i - 1]) / seg;
  const a = pts[i - 1], b = pts[i];
  return {
    x: lerp(a.x, b.x, f),
    y: lerp(a.y, b.y, f),
    ang: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

/** Signed area (positive = counter-clockwise in y-up space). */
function signedArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** Remove duplicate and near-collinear vertices (smaller glyf, same shape). */
function simplify(pts, tol = 0.55) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last) { out.push(p); continue; }
    if (Math.hypot(last.x - p.x, last.y - p.y) < tol) continue;
    out.push(p);
  }
  if (out.length < 4) return out;
  const res = [];
  for (let i = 0; i < out.length; i++) {
    const a = res[res.length - 1] ?? out[out.length - 1];
    const b = out[i];
    const c = out[(i + 1) % out.length];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const span = Math.hypot(c.x - a.x, c.y - a.y) || 1;
    if (Math.abs(cross) / span < 0.35) continue; // deviation < 0.35 units
    res.push(b);
  }
  return res.length >= 3 ? res : out;
}

/** A spiral hook appended to a stroke end (angles in degrees). */
function curlPoints(pt, ang, radius, sweep) {
  const sign = Math.sign(sweep) || 1;
  const c = {
    x: pt.x + radius * Math.cos(ang + sign * 90 * DEG),
    y: pt.y + radius * Math.sin(ang + sign * 90 * DEG),
  };
  const a0 = ang - sign * 90 * DEG;
  const steps = clamp(Math.ceil(Math.abs(sweep) / 16), 3, 14);
  const out = [];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + sweep * DEG * (i / steps);
    out.push({ x: c.x + radius * Math.cos(a), y: c.y + radius * Math.sin(a) });
  }
  return out;
}

function angleOf(pts, from, to) {
  const n = pts.length;
  const a = pts[from < 0 ? n + from : from];
  const b = pts[to < 0 ? n + to : to];
  return Math.atan2(b.y - a.y, b.x - a.x);
}

/* ══════════════════════════════════════════════════════════════════════════
   2. Path rendering — centreline → contours
   ══════════════════════════════════════════════════════════════════════════ */

/** Offset a sampled centreline into a closed ribbon contour. */
function ribbon(center, widths, roundCaps = true) {
  const n = center.length;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const prev = center[Math.max(0, i - 1)];
    const next = center[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x, ty = next.y - prev.y;
    const l = Math.hypot(tx, ty) || 1;
    tx /= l; ty /= l;
    const nx = -ty, ny = tx;
    const hw = widths[i] / 2;
    left.push({ x: center[i].x + nx * hw, y: center[i].y + ny * hw });
    right.push({ x: center[i].x - nx * hw, y: center[i].y - ny * hw });
  }
  const ring = [...left];
  // end cap: half circle from left[n-1] around the tip to right[n-1]
  if (roundCaps && widths[n - 1] > 6) {
    const tipAng = Math.atan2(center[n - 1].y - center[n - 2].y, center[n - 1].x - center[n - 2].x);
    const hw = widths[n - 1] / 2;
    for (let i = 1; i < 4; i++) {
      const a = tipAng + (90 - 180 * (i / 4)) * DEG;
      ring.push({ x: center[n - 1].x + Math.cos(a) * hw, y: center[n - 1].y + Math.sin(a) * hw });
    }
  }
  for (let i = n - 1; i >= 0; i--) ring.push(right[i]);
  if (roundCaps && widths[0] > 6) {
    const ang = Math.atan2(center[0].y - center[1].y, center[0].x - center[1].x);
    const hw = widths[0] / 2;
    for (let i = 1; i < 4; i++) {
      const a = ang + (90 - 180 * (i / 4)) * DEG;
      ring.push({ x: center[0].x + Math.cos(a) * hw, y: center[0].y + Math.sin(a) * hw });
    }
  }
  return ring;
}

/** Filled disc; `hole` adds a counter-clockwise counter (sucker / eye). */
function disc(cx, cy, r, hole = 0) {
  const contours = [];
  const steps = clamp(Math.ceil((2 * Math.PI * r) / 22), 8, 40);
  const outer = sampleEllipse(cx, cy, r, r, 90, 450, steps).slice(0, -1);
  contours.push({ pts: outer, hole: false });
  if (hole > 0) {
    const inner = sampleEllipse(cx, cy, hole, hole, 90, 450, steps).slice(0, -1);
    contours.push({ pts: inner, hole: true });
  }
  return contours;
}

/** Elliptical ring: outer contour + counter hole. */
function ellipseRing(cx, cy, rx, ry, th) {
  const steps = clamp(Math.ceil((2 * Math.PI * (rx + ry) / 2) / 26), 10, 48);
  return [
    { pts: sampleEllipse(cx, cy, rx, ry, 90, 450, steps).slice(0, -1), hole: false },
    {
      pts: sampleEllipse(cx, cy, rx - th, ry - th, 90, 450, steps).slice(0, -1),
      hole: true,
    },
  ];
}

/** Build the centreline + width table for one stroke spec. */
function strokeCentreline(spec, style) {
  let pts = spec.pts.map((p) => ({ x: p[0], y: p[1], hard: p[2] ? 1 : 0 }));
  if (spec.raw) {
    // already a dense centreline (arc)
    pts = pts.map((p) => ({ x: p.x, y: p.y }));
  } else {
    // append/prepend curls in control-point space using end tangents
    if (spec.curlStart) {
      const ang = angleOf(pts, 1, 0);
      const r = spec.curlStart.r * style.curl;
      const sw = spec.curlStart.sw * style.curl;
      if (r > 0.5 && sw !== 0) {
        const hook = curlPoints(pts[0], ang, r, sw).reverse();
        pts = [...hook.map((p) => ({ x: p.x, y: p.y })), ...pts];
      }
    }
    if (spec.curlEnd) {
      const ang = angleOf(pts, -2, -1);
      const r = spec.curlEnd.r * style.curl;
      const sw = spec.curlEnd.sw * style.curl;
      if (r > 0.5 && sw !== 0) {
        const hook = curlPoints(pts[pts.length - 1], ang, r, sw);
        pts = [...pts, ...hook.map((p) => ({ x: p.x, y: p.y }))];
      }
    }
    pts = spline(pts);
  }
  const acc = cumulative(pts);
  const total = acc[acc.length - 1] || 1;
  const w0 = (spec.w0 ?? 72) * style.w;
  const w1 = (spec.w1 ?? 44) * style.w;
  const belly = spec.belly ?? 0;
  const widths = pts.map((_, i) => {
    const t = acc[i] / total;
    return Math.max(6, lerp(w0, w1, t) * (1 + belly * Math.sin(Math.PI * t)));
  });
  return { pts, acc, widths, total };
}

/** Render one path spec into contours. `spec.scale` pre-scales the result. */
function renderSpec(spec, style) {
  const contours = renderSpecRaw(spec, style);
  if (spec.scale && spec.scale !== 1) {
    return contours.map((c) => ({
      ...c,
      pts: c.pts.map((p) => ({ x: p.x * spec.scale, y: p.y * spec.scale })),
    }));
  }
  return contours;
}

function renderSpecRaw(spec, style) {
  if (spec.t === 'ring') {
    return ellipseRing(spec.cx, spec.cy, spec.rx, spec.ry, spec.th * style.w);
  }
  if (spec.t === 'dot') {
    const r = spec.r * style.w;
    return disc(spec.cx, spec.cy, r, spec.hole ? spec.hole * style.w : 0);
  }
  // stroke / arc
  const { pts, acc, widths, total } = strokeCentreline(spec, style);
  const contours = [{ pts: simplify(ribbon(pts, widths, spec.caps !== false)), hole: false }];
  if (style.suck && spec.suckers) {
    // Width at fraction t of the centreline (interpolated between samples).
    const widthAt = (t) => {
      const target = clamp(t, 0, 1) * total;
      let i = 1;
      while (i < acc.length - 1 && acc[i] < target) i++;
      const f = (target - acc[i - 1]) / ((acc[i] - acc[i - 1]) || 1);
      return lerp(widths[i - 1], widths[i], f);
    };
    for (const t of spec.suckers) {
      const s = sampleAt(pts, acc, t);
      // Bulb slightly fatter than the arm, eye punched through it.
      const bulb = widthAt(t) * (spec.suckerScale ?? 0.72) + 6;
      for (const c of disc(s.x, s.y, bulb, bulb * (spec.suckerEye ?? 0.34))) contours.push(c);
    }
  }
  return contours;
}

/* ══════════════════════════════════════════════════════════════════════════
   3. Glyph assembly
   ══════════════════════════════════════════════════════════════════════════ */

/** Render + normalise a glyph: winding, sidebearings, advance width. */
function buildGlyph(def, style) {
  let contours = [];
  for (const spec of def.paths) contours.push(...renderSpec(spec, style));

  if (style.scale && style.scale !== 1) {
    contours = contours.map((c) => ({
      ...c,
      pts: c.pts.map((p) => ({ x: p.x * style.scale, y: p.y * style.scale })),
    }));
  }

  // winding: outer clockwise (area < 0), holes counter-clockwise (area > 0)
  contours = contours
    .map((c) => {
      const a = signedArea(c.pts);
      const wantPositive = !!c.hole;
      const isPositive = a > 0;
      return isPositive === wantPositive ? c : { ...c, pts: c.pts.slice().reverse() };
    })
    .filter((c) => c.pts.length >= 3);

  // bbox
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of contours) {
    for (const p of c.pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  if (!contours.length) {
    return { contours: [], advance: def.advance ?? 300, lsb: 0, bbox: null };
  }

  // shift so the ink starts at MIN_LSB (per-glyph override via def.lsb)
  const targetLsb = def.lsb ?? MIN_LSB;
  const dx = targetLsb - Math.round(minX);
  for (const c of contours) for (const p of c.pts) { p.x += dx; p.y = Math.round(p.y); }
  for (const c of contours) for (const p of c.pts) { p.x = Math.round(p.x); }

  minX = Math.round(minX + dx);
  maxX = Math.round(maxX + dx);

  const rsb = def.rsb ?? (def.lower ? RSB_LOWER : RSB_DEFAULT);
  const advance = def.advance ?? Math.ceil(maxX) + rsb;

  return {
    contours,
    advance,
    lsb: Math.round(minX),
    bbox: { minX: Math.round(minX), maxX: Math.round(maxX), minY: Math.round(minY), maxY: Math.round(maxY) },
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   4. Glyph definitions
   ══════════════════════════════════════════════════════════════════════════ */

const st = (pts, o = {}) => ({ t: 'stroke', pts, ...o });
const arc = (cx, cy, rx, ry, a0, a1, o = {}) => ({
  t: 'arc', cx, cy, rx, ry, a0, a1, raw: true, ...o,
  pts: sampleEllipse(cx, cy, rx, ry, a0, a1, ellipseSteps(rx, ry, a0, a1)).map((p) => [p.x, p.y]),
});
const ring = (cx, cy, rx, ry, th) => ({ t: 'ring', cx, cy, rx, ry, th });
const dot = (cx, cy, r, hole) => ({ t: 'dot', cx, cy, r, hole });

// curl shorthands (angles are degrees of sweep; sign chooses hook side)
const CURL = (r, sw) => ({ r, sw });
const CAP_W0 = 78, CAP_W1 = 46;
const LOW_W0 = 70, LOW_W1 = 44;

/* Uppercase ─────────────────────────────────────────────────────────────── */
const CAPS = {
  A: [
    st([[300, 692], [190, 370], [92, 14]], { w0: 44, w1: 84, curlEnd: CURL(46, -150), suckers: [0.72] }),
    st([[300, 692], [412, 370], [512, 14]], { w0: 44, w1: 84, curlEnd: CURL(46, 150), suckers: [0.72] }),
    st([[158, 252], [302, 224], [456, 252]], { w0: 34, w1: 34 }),
  ],
  B: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 86, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    arc(110, 540, 258, 158, -90, 90, { w0: 56, w1: 46, curlEnd: CURL(34, 150), suckers: [0.92] }),
    arc(110, 188, 300, 188, -90, 90, { w0: 58, w1: 60, curlEnd: CURL(38, 150), suckers: [0.92] }),
  ],
  C: [arc(334, 350, 244, 252, 46, 314, { w0: 62, w1: 62, curlStart: CURL(40, 130), curlEnd: CURL(44, -140), suckers: [0.06, 0.94] })],
  D: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 86, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    arc(110, 350, 306, 348, -90, 90, { w0: 60, w1: 62, curlEnd: CURL(44, 145), suckers: [0.9] }),
  ],
  E: [
    st([[118, 12], [114, 350], [118, 688]], { w0: 88, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    st([[112, 688], [300, 696], [470, 686]], { w0: 58, w1: 40, curlEnd: CURL(38, 145), suckers: [0.94] }),
    st([[112, 352], [280, 358], [420, 348]], { w0: 54, w1: 40, curlEnd: CURL(34, 140) }),
    st([[112, 14], [300, 6], [494, 16]], { w0: 58, w1: 40, curlEnd: CURL(40, -145), suckers: [0.94] }),
  ],
  F: [
    st([[118, 12], [114, 350], [118, 688]], { w0: 88, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    st([[112, 688], [300, 696], [470, 686]], { w0: 58, w1: 40, curlEnd: CURL(38, 145), suckers: [0.94] }),
    st([[112, 352], [280, 358], [424, 348]], { w0: 54, w1: 40, curlEnd: CURL(34, 140) }),
  ],
  G: [
    arc(334, 350, 244, 252, 44, 322, { w0: 62, w1: 64, curlStart: CURL(40, 130), suckers: [0.06] }),
    st([[520, 196], [540, 300], [512, 336], [386, 330]], { w0: 60, w1: 40, curlEnd: CURL(36, 140), suckers: [0.5] }),
  ],
  H: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 86, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    st([[550, 12], [546, 350], [550, 688]], { w0: 86, w1: 58, curlStart: CURL(40, -140), curlEnd: CURL(38, 140) }),
    st([[114, 352], [330, 342], [548, 352]], { w0: 50, w1: 50 }),
  ],
  I: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 88, w1: 60, curlStart: CURL(42, 150), curlEnd: CURL(40, -150), suckers: [0.16, 0.84] }),
  ],
  J: [
    st([[420, 690], [416, 380], [386, 140], [286, 30], [150, 60], [96, 150]], {
      w0: 62, w1: 62, curlStart: CURL(38, -140), curlEnd: CURL(44, -150), suckers: [0.78],
    }),
  ],
  K: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 86, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    st([[152, 330], [340, 520], [510, 690]], { w0: 58, w1: 42, curlEnd: CURL(40, 150), suckers: [0.86] }),
    st([[186, 362], [360, 180], [546, 12]], { w0: 54, w1: 42, curlEnd: CURL(42, -150), suckers: [0.86] }),
  ],
  L: [
    st([[118, 12], [114, 350], [118, 688]], { w0: 88, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    st([[112, 16], [300, 8], [496, 18]], { w0: 58, w1: 42, curlEnd: CURL(42, -150), suckers: [0.94] }),
  ],
  M: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 84, w1: 56, curlStart: CURL(38, 140), curlEnd: CURL(36, -140) }),
    st([[112, 686], [236, 470], [340, 318]], { w0: 44, w1: 58, suckers: [0.88] }),
    st([[340, 318], [444, 470], [566, 686]], { w0: 58, w1: 44, suckers: [0.12] }),
    st([[566, 686], [570, 350], [566, 12]], { w0: 56, w1: 84, curlStart: CURL(36, -140), curlEnd: CURL(38, 140) }),
  ],
  N: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 84, w1: 56, curlStart: CURL(38, 140), curlEnd: CURL(36, -140) }),
    st([[112, 684], [330, 420], [548, 88]], { w0: 50, w1: 56, suckers: [0.9] }),
    st([[548, 12], [552, 350], [548, 688]], { w0: 84, w1: 56, curlStart: CURL(36, -140), curlEnd: CURL(38, 140) }),
  ],
  O: [ring(336, 350, 246, 264, 70), dot(336, 350, 46, 16)],
  P: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 86, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    arc(110, 502, 272, 190, -90, 90, { w0: 60, w1: 56, curlEnd: CURL(40, 150), suckers: [0.9] }),
  ],
  Q: [
    ring(336, 350, 246, 264, 70),
    dot(336, 350, 46, 16),
    st([[392, 214], [520, 68], [604, -34]], { w0: 62, w1: 38, curlEnd: CURL(40, 140), suckers: [0.82] }),
  ],
  R: [
    st([[112, 12], [108, 350], [112, 688]], { w0: 86, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(38, -140) }),
    arc(110, 502, 272, 190, -90, 90, { w0: 60, w1: 56, curlEnd: CURL(40, 150), suckers: [0.9] }),
    st([[238, 316], [386, 168], [544, 12]], { w0: 58, w1: 42, curlEnd: CURL(42, -150), suckers: [0.86] }),
  ],
  S: [
    st([[534, 586], [430, 700], [270, 690], [172, 546], [300, 402], [472, 268], [438, 106], [296, 14], [140, 78]], {
      w0: 54, w1: 54, belly: 0.16, curlStart: CURL(40, 120), curlEnd: CURL(44, -140), suckers: [0.94],
    }),
  ],
  T: [
    st([[86, 692], [330, 676], [574, 692]], { w0: 44, w1: 44, curlStart: CURL(32, 130), curlEnd: CURL(32, -130), suckers: [0.06, 0.94] }),
    st([[330, 688], [336, 350], [330, 18]], { w0: 60, w1: 86, curlEnd: CURL(42, -150), suckers: [0.86] }),
  ],
  U: [
    st([[116, 690], [110, 320], [176, 96], [336, 26], [488, 96], [546, 330], [540, 690]], {
      w0: 58, w1: 44, curlStart: CURL(38, 140), curlEnd: CURL(38, -140), suckers: [0.94],
    }),
  ],
  V: [
    st([[96, 692], [300, 120], [332, 22], [364, 120], [568, 692]], {
      w0: 60, w1: 44, curlStart: CURL(40, 140), curlEnd: CURL(40, -140), suckers: [0.06, 0.94],
    }),
  ],
  W: [
    st([[76, 692], [214, 96], [352, 470], [490, 96], [628, 692]], {
      w0: 56, w1: 44, curlStart: CURL(38, 140), curlEnd: CURL(38, -140), suckers: [0.05, 0.95],
    }),
  ],
  X: [
    st([[104, 690], [330, 350], [556, 14]], { w0: 56, w1: 58, curlStart: CURL(40, 140), curlEnd: CURL(42, 140), suckers: [0.08, 0.92] }),
    st([[556, 690], [330, 350], [104, 14]], { w0: 56, w1: 58, curlStart: CURL(40, -140), curlEnd: CURL(42, -140), suckers: [0.08, 0.92] }),
  ],
  Y: [
    st([[98, 690], [330, 382], [562, 690]], { w0: 58, w1: 44, curlStart: CURL(38, 140), curlEnd: CURL(38, -140), suckers: [0.06] }),
    st([[330, 384], [334, 200], [330, 16]], { w0: 58, w1: 84, curlEnd: CURL(42, -150), suckers: [0.8] }),
  ],
  Z: [
    st([[112, 688], [330, 696], [546, 686, 1], [330, 360], [112, 22, 1], [330, 12], [556, 22]], {
      w0: 46, w1: 46, curlStart: CURL(38, 140), curlEnd: CURL(40, -140), suckers: [0.05, 0.95],
    }),
  ],
};

/* Lowercase ─────────────────────────────────────────────────────────────── */
const LOWS = {
  a: [
    ring(250, 238, 162, 206, 60),
    dot(250, 238, 32, 11),
    st([[428, 466], [436, 250], [426, 44]], { w0: 64, w1: 78, curlEnd: CURL(34, -140), suckers: [0.7] }),
  ],
  b: [
    st([[116, 776], [110, 400], [116, 16]], { w0: 52, w1: 78, curlStart: CURL(32, 130), curlEnd: CURL(34, -130) }),
    arc(116, 236, 214, 230, -90, 90, { w0: 60, w1: 62, curlEnd: CURL(32, 145), suckers: [0.9] }),
  ],
  c: [arc(278, 236, 196, 230, 48, 312, { w0: 58, w1: 58, curlStart: CURL(30, 120), curlEnd: CURL(32, -130), suckers: [0.06, 0.94] })],
  d: [
    st([[430, 776], [436, 400], [430, 16]], { w0: 52, w1: 78, curlStart: CURL(32, -130), curlEnd: CURL(34, 130) }),
    arc(430, 236, 214, 230, 90, 270, { w0: 60, w1: 62, curlEnd: CURL(32, -145), suckers: [0.9] }),
  ],
  e: [
    arc(278, 236, 196, 230, 6, 330, { w0: 58, w1: 58, curlStart: CURL(30, 120), suckers: [0.94] }),
    st([[84, 258], [278, 268], [468, 258]], { w0: 46, w1: 42 }),
  ],
  f: [
    st([[192, 14], [192, 340], [212, 620], [300, 748], [426, 714]], {
      w0: 72, w1: 48, curlEnd: CURL(30, 130), suckers: [0.9],
    }),
    st([[70, 462], [196, 454], [326, 462]], { w0: 44, w1: 38, curlEnd: CURL(26, 130) }),
  ],
  g: [
    ring(250, 238, 164, 206, 58),
    dot(250, 238, 32, 11),
    st([[428, 466], [424, 140], [400, -70], [306, -178], [166, -158]], {
      w0: 64, w1: 66, curlEnd: CURL(36, -150), suckers: [0.62],
    }),
  ],
  h: [
    st([[112, 776], [106, 400], [112, 14]], { w0: 52, w1: 78, curlStart: CURL(32, 130), curlEnd: CURL(34, -130) }),
    st([[112, 300], [212, 452], [358, 442], [436, 258], [434, 16]], {
      w0: 56, w1: 62, curlEnd: CURL(32, -140), suckers: [0.84],
    }),
  ],
  i: [
    dot(112, 620, 46, 16),
    st([[112, 466], [110, 240], [112, 14]], { w0: 66, w1: 76, curlEnd: CURL(32, -140) }),
  ],
  j: [
    dot(186, 620, 46, 16),
    st([[186, 466], [182, 120], [162, -96], [90, -192], [16, -160]], {
      w0: 68, w1: 62, curlEnd: CURL(32, -140),
    }),
  ],
  k: [
    st([[112, 776], [106, 400], [112, 14]], { w0: 52, w1: 78, curlStart: CURL(32, 130), curlEnd: CURL(34, -130) }),
    st([[352, 462], [182, 258, 1], [392, 16]], { w0: 52, w1: 58, curlStart: CURL(28, 120), curlEnd: CURL(30, -140), suckers: [0.94] }),
  ],
  l: [
    st([[112, 776], [106, 400], [128, 84], [214, 20]], { w0: 52, w1: 72, curlStart: CURL(32, 130), curlEnd: CURL(32, -140) }),
  ],
  m: [
    st([[112, 466], [108, 240], [112, 14]], { w0: 66, w1: 78, curlStart: CURL(30, 130), curlEnd: CURL(30, -130) }),
    st([[112, 320], [192, 452], [282, 434], [304, 254], [302, 14]], { w0: 54, w1: 62, curlEnd: CURL(30, -140), suckers: [0.84] }),
    st([[302, 320], [382, 452], [472, 434], [494, 254], [492, 14]], { w0: 54, w1: 62, curlEnd: CURL(30, -140), suckers: [0.84] }),
  ],
  n: [
    st([[112, 466], [108, 240], [112, 14]], { w0: 66, w1: 78, curlStart: CURL(30, 130), curlEnd: CURL(30, -130) }),
    st([[112, 300], [212, 452], [346, 442], [414, 258], [412, 16]], { w0: 56, w1: 62, curlEnd: CURL(32, -140), suckers: [0.84] }),
  ],
  o: [ring(268, 236, 198, 232, 62), dot(268, 236, 42, 14)],
  p: [
    st([[116, 466], [110, 236], [116, -168]], { w0: 76, w1: 54, curlStart: CURL(30, 130), curlEnd: CURL(30, -130) }),
    arc(116, 236, 214, 230, -90, 90, { w0: 60, w1: 62, curlEnd: CURL(32, 145), suckers: [0.9] }),
  ],
  q: [
    st([[430, 466], [436, 236], [430, -168]], { w0: 76, w1: 54, curlStart: CURL(30, -130), curlEnd: CURL(30, 130) }),
    arc(430, 236, 214, 230, 90, 270, { w0: 60, w1: 62, curlEnd: CURL(32, -145), suckers: [0.9] }),
  ],
  r: [
    st([[114, 466], [108, 240], [114, 14]], { w0: 66, w1: 78, curlStart: CURL(30, 130), curlEnd: CURL(30, -130) }),
    st([[114, 320], [196, 456], [336, 446]], { w0: 54, w1: 46, curlEnd: CURL(34, 145), suckers: [0.9] }),
  ],
  s: [
    st([[412, 396], [300, 468], [176, 430], [158, 336], [280, 250], [396, 168], [356, 58], [232, 18], [104, 74]], {
      w0: 48, w1: 48, belly: 0.14, curlStart: CURL(28, 120), curlEnd: CURL(32, -140), suckers: [0.94],
    }),
  ],
  t: [
    st([[214, 712], [206, 320], [232, 112], [336, 32], [412, 66]], { w0: 52, w1: 70, curlEnd: CURL(28, -120), suckers: [0.78] }),
    st([[68, 462], [210, 454], [352, 462]], { w0: 44, w1: 38, curlEnd: CURL(28, 140) }),
  ],
  u: [
    st([[110, 466], [106, 230], [150, 62], [300, 24], [432, 88], [452, 230], [450, 466]], {
      w0: 68, w1: 62, curlStart: CURL(28, 130), curlEnd: CURL(28, -130), suckers: [0.94],
    }),
  ],
  v: [
    st([[96, 462], [266, 96], [282, 26], [298, 96], [456, 462]], {
      w0: 66, w1: 50, curlStart: CURL(28, 130), curlEnd: CURL(28, -130), suckers: [0.08, 0.92],
    }),
  ],
  w: [
    st([[66, 462], [176, 70], [286, 318], [396, 70], [506, 462]], {
      w0: 62, w1: 48, curlStart: CURL(26, 130), curlEnd: CURL(26, -130), suckers: [0.06, 0.94],
    }),
  ],
  x: [
    st([[102, 462], [270, 60]], { w0: 62, w1: 54, curlStart: CURL(28, 130), curlEnd: CURL(30, 140), suckers: [0.9] }),
    st([[442, 462], [270, 60]], { w0: 62, w1: 54, curlStart: CURL(28, -130), curlEnd: CURL(30, -140), suckers: [0.9] }),
  ],
  y: [
    st([[104, 462], [252, 130], [286, 56]], { w0: 66, w1: 56, curlStart: CURL(26, 130), curlEnd: CURL(24, -130), suckers: [0.84] }),
    st([[450, 462], [266, 104], [184, -84], [96, -184], [22, -168]], {
      w0: 60, w1: 54, curlStart: CURL(26, -130), curlEnd: CURL(28, -130), suckers: [0.44],
    }),
  ],
  z: [
    st([[112, 462], [274, 470], [436, 458, 1], [268, 220], [112, 16, 1], [282, 10], [452, 18]], {
      w0: 50, w1: 46, curlStart: CURL(26, 130), curlEnd: CURL(28, -140), suckers: [0.05, 0.95],
    }),
  ],
};

/* Digits ────────────────────────────────────────────────────────────────── */
const DIGITS = {
  0: [ring(300, 346, 212, 318, 70), dot(300, 346, 44, 15)],
  1: [
    st([[300, 688], [300, 350], [298, 16]], { w0: 60, w1: 88, curlEnd: CURL(36, -140) }),
    st([[302, 686], [226, 610], [156, 570]], { w0: 50, w1: 38, curlEnd: CURL(28, -130), suckers: [0.86] }),
    st([[112, 16], [290, 8], [470, 18]], { w0: 42, w1: 38, curlEnd: CURL(34, -140) }),
  ],
  2: [
    st([[112, 566], [212, 690], [386, 682], [480, 540], [432, 396], [272, 236], [116, 40, 1], [330, 14], [532, 24]], {
      w0: 56, w1: 46, curlStart: CURL(38, 140), curlEnd: CURL(40, -150), suckers: [0.06, 0.94],
    }),
  ],
  3: [
    st([[130, 600], [280, 694], [432, 630], [428, 500], [300, 400], [196, 392]], {
      w0: 52, w1: 56, curlStart: CURL(36, 140), suckers: [0.9],
    }),
    st([[300, 400], [464, 326], [470, 176], [376, 46], [230, 12], [98, 82]], {
      w0: 56, w1: 50, curlEnd: CURL(40, -150), suckers: [0.94],
    }),
  ],
  4: [
    st([[404, 14], [404, 350], [404, 690]], { w0: 86, w1: 58, curlStart: CURL(38, 140), curlEnd: CURL(38, -140) }),
    st([[398, 686], [238, 414], [76, 214, 1], [300, 206], [548, 214]], {
      w0: 54, w1: 44, curlStart: CURL(34, 140), curlEnd: CURL(38, -150), suckers: [0.94],
    }),
  ],
  5: [
    st([[506, 688], [336, 698], [168, 686, 1], [156, 640, 1], [156, 434]], {
      w0: 46, w1: 54, curlStart: CURL(32, 130),
    }),
    st([[156, 434], [330, 450], [470, 348], [470, 160], [334, 30], [166, 70]], {
      w0: 54, w1: 50, curlEnd: CURL(36, -140), suckers: [0.94],
    }),
  ],
  6: [
    st([[152, 300], [162, 500], [280, 690], [424, 660]], {
      w0: 62, w1: 52, curlEnd: CURL(38, 140), suckers: [0.94],
    }),
    ring(292, 192, 168, 182, 58),
    dot(292, 192, 34, 12),
  ],
  7: [
    st([[112, 688], [300, 696], [508, 686, 1], [356, 376], [206, 20]], {
      w0: 46, w1: 62, curlStart: CURL(38, 140), curlEnd: CURL(42, -150), suckers: [0.06, 0.9],
    }),
  ],
  8: [
    ring(296, 540, 160, 158, 58),
    ring(296, 190, 186, 184, 60),
    dot(296, 540, 32, 11),
    dot(296, 190, 36, 12),
  ],
  9: [
    st([[448, 420], [438, 220], [320, 30], [176, 60]], {
      w0: 62, w1: 52, curlEnd: CURL(38, -150), suckers: [0.94],
    }),
    ring(308, 512, 168, 182, 58),
    dot(308, 512, 34, 12),
  ],
};

/* Punctuation & symbols ─────────────────────────────────────────────────── */
const SYMBOLS = {
  exclam: [
    st([[104, 690], [104, 470], [104, 250]], { w0: 66, w1: 44, curlEnd: CURL(30, -140), suckers: [0.88] }),
    dot(104, 60, 56, 18),
  ],
  question: [
    st([[92, 556], [176, 668], [304, 690], [416, 616], [412, 470], [308, 364], [268, 286], [268, 172]], {
      w0: 54, w1: 52, curlStart: CURL(34, 130), curlEnd: CURL(34, 140), suckers: [0.9],
    }),
    dot(268, 60, 54, 18),
  ],
  period: [dot(72, 58, 60, 18)],
  comma: [
    dot(72, 58, 56, 18),
    st([[78, 44], [70, -40], [26, -108]], { w0: 50, w1: 24, curlEnd: CURL(26, -150) }),
  ],
  colon: [dot(74, 366, 56, 18), dot(74, 58, 60, 18)],
  semicolon: [
    dot(74, 366, 56, 18),
    dot(74, 58, 56, 18),
    st([[80, 44], [72, -40], [28, -108]], { w0: 50, w1: 24, curlEnd: CURL(26, -150) }),
  ],
  quotesingle: [st([[76, 690], [84, 604], [76, 512]], { w0: 46, w1: 32, curlEnd: CURL(24, -140), suckers: [0.5] })],
  quotedbl: [
    st([[76, 690], [84, 604], [76, 512]], { w0: 46, w1: 32, curlEnd: CURL(24, -140), suckers: [0.5] }),
    st([[196, 690], [204, 604], [196, 512]], { w0: 46, w1: 32, curlEnd: CURL(24, -140), suckers: [0.5] }),
  ],
  hyphen: [st([[62, 300], [200, 312], [342, 300]], { w0: 44, w1: 44, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) })],
  underscore: [st([[18, -116], [256, -128], [494, -116]], { w0: 42, w1: 42, curlStart: CURL(24, 120), curlEnd: CURL(24, -130) })],
  plus: [
    st([[64, 330], [240, 342], [416, 330]], { w0: 44, w1: 44, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
    st([[240, 176], [240, 342], [240, 508]], { w0: 44, w1: 44, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
  ],
  equal: [
    st([[64, 416], [240, 428], [416, 416]], { w0: 44, w1: 44, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
    st([[64, 226], [240, 238], [416, 226]], { w0: 44, w1: 44, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
  ],
  slash: [
    st([[62, -44], [240, 330], [424, 704]], { w0: 52, w1: 46, curlStart: CURL(30, 130), curlEnd: CURL(30, -140) }),
  ],
  backslash: [
    st([[424, -44], [240, 330], [62, 704]], { w0: 52, w1: 46, curlStart: CURL(30, 130), curlEnd: CURL(30, -140) }),
  ],
  parenleft: [arc(344, 340, 232, 378, 128, 232, { w0: 60, w1: 48, curlStart: CURL(34, 130), curlEnd: CURL(34, -130) })],
  parenright: [arc(116, 340, 232, 378, -52, 52, { w0: 60, w1: 48, curlStart: CURL(34, 130), curlEnd: CURL(34, -130) })],
  bracketleft: [
    st([[344, 688], [116, 690, 1], [112, 350], [116, 8, 1], [344, 12]], {
      w0: 60, w1: 48, curlStart: CURL(32, 140), curlEnd: CURL(32, -140),
    }),
  ],
  bracketright: [
    st([[96, 688], [324, 690, 1], [328, 350], [324, 8, 1], [96, 12]], {
      w0: 60, w1: 48, curlStart: CURL(32, 140), curlEnd: CURL(32, -140),
    }),
  ],
  braceleft: [
    st([[352, 690], [232, 664], [222, 528], [150, 388], [58, 350], [150, 312], [222, 172], [232, 36], [352, 12]], {
      w0: 54, w1: 50, curlStart: CURL(30, 140), curlEnd: CURL(30, -140),
    }),
  ],
  braceright: [
    st([[92, 690], [212, 664], [222, 528], [294, 388], [386, 350], [294, 312], [222, 172], [212, 36], [92, 12]], {
      w0: 54, w1: 50, curlStart: CURL(30, 140), curlEnd: CURL(30, -140),
    }),
  ],
  ampersand: [
    // one continuous swan: upper bowl (self-crossing), lower bowl, exit terminal
    st([[496, 678], [356, 702], [228, 648], [190, 542], [258, 434], [364, 338], [466, 250], [500, 130], [400, 28], [240, 44], [146, 156], [190, 306], [330, 442], [520, 590], [606, 644]], {
      w0: 50, w1: 42, curlStart: CURL(28, 130), curlEnd: CURL(30, -140), suckers: [0.96],
    }),
  ],
  at: [
    arc(356, 340, 288, 292, -22, 298, { w0: 52, w1: 52, curlStart: CURL(32, 120), suckers: [0.06] }),
    ring(344, 336, 130, 150, 52),
    dot(344, 336, 28, 10),
    st([[472, 336], [476, 264], [452, 190]], { w0: 44, w1: 34, curlEnd: CURL(26, 140) }),
  ],
  numbersign: [
    st([[184, 14], [176, 350], [204, 690]], { w0: 52, w1: 44, curlStart: CURL(28, 130), curlEnd: CURL(28, -130) }),
    st([[366, 14], [358, 350], [386, 690]], { w0: 52, w1: 44, curlStart: CURL(28, 130), curlEnd: CURL(28, -130) }),
    st([[74, 500], [280, 512], [488, 500]], { w0: 44, w1: 44, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
    st([[64, 214], [270, 226], [478, 214]], { w0: 44, w1: 44, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
  ],
  percent: [
    ring(170, 552, 116, 122, 48),
    dot(170, 552, 26, 9),
    ring(430, 158, 116, 122, 48),
    dot(430, 158, 26, 9),
    st([[478, 690], [300, 360], [122, 16]], { w0: 50, w1: 46, curlStart: CURL(30, 130), curlEnd: CURL(30, -140) }),
  ],
  asterisk: [
    dot(200, 470, 60, 20),
    st([[200, 486], [196, 620], [190, 706]], { w0: 44, w1: 30, curlEnd: CURL(24, 140) }),
    st([[200, 452], [196, 320], [190, 234]], { w0: 44, w1: 30, curlEnd: CURL(24, 140) }),
    st([[214, 482], [330, 540], [398, 584]], { w0: 44, w1: 30, curlEnd: CURL(24, -140) }),
    st([[182, 458], [70, 400], [2, 356]], { w0: 44, w1: 30, curlEnd: CURL(24, 140) }),
    st([[186, 484], [66, 556], [-6, 604]], { w0: 44, w1: 30, curlEnd: CURL(24, -140) }),
    st([[214, 456], [334, 384], [406, 336]], { w0: 44, w1: 30, curlEnd: CURL(24, 140) }),
  ],
  less: [st([[360, 540], [232, 344], [360, 148]], { w0: 58, w1: 46, curlStart: CURL(32, 130), curlEnd: CURL(32, -130) })],
  greater: [st([[96, 540], [224, 344], [96, 148]], { w0: 58, w1: 46, curlStart: CURL(32, 130), curlEnd: CURL(32, -130) })],
};

/* Accents ───────────────────────────────────────────────────────────────── */
const ACUTE = (x, y) => [st([[x, y], [x + 44, y + 60], [x + 66, y + 116]], { w0: 46, w1: 30, curlEnd: CURL(26, -140), suckers: [0.4] })];
const GRAVE = (x, y) => [st([[x + 66, y], [x + 22, y + 60], [x, y + 116]], { w0: 46, w1: 30, curlEnd: CURL(26, 140), suckers: [0.4] })];
const CIRC = (x, y) => [st([[x - 26, y], [x + 12, y + 96], [x + 42, y + 104]], { w0: 44, w1: 30, curlEnd: CURL(26, -140) })];
const DIAE = (x, y) => [dot(x - 18, y + 56, 34, 11), dot(x + 96, y + 56, 34, 11)];
const TILDE = (x, y) => [
  st([[x - 20, y + 40], [x + 22, y + 100], [x + 66, y + 76], [x + 112, y + 34]], {
    w0: 40, w1: 30, curlStart: CURL(24, 130), curlEnd: CURL(24, -140),
  }),
];

/* ══════════════════════════════════════════════════════════════════════════
   5. Font specification — charset + glyph order
   ══════════════════════════════════════════════════════════════════════════ */

/** Base glyph name → path list. */
const GLYPHS = new Map();
const add = (name, paths, opts = {}) => GLYPHS.set(name, { name, paths, ...opts });

for (const [ch, paths] of Object.entries(CAPS)) add(ch, paths);
for (const [ch, paths] of Object.entries(LOWS)) add(ch, paths, { lower: true });
for (const [ch, paths] of Object.entries(DIGITS)) add(ch, paths, { rsb: 62 });
for (const [name, paths] of Object.entries(SYMBOLS)) add(name, paths);

// Accented Latin: base glyph + accent, composed from the same skeletons
const ACCENTS = [
  ['aacute', 'a', () => ACUTE(196, 552)],
  ['agrave', 'a', () => GRAVE(196, 552)],
  ['acircumflex', 'a', () => CIRC(286, 552)],
  ['adieresis', 'a', () => DIAE(206, 552)],
  ['ccedilla', 'c', () => [st([[286, 34], [272, -46], [206, -120]], { w0: 50, w1: 24, curlEnd: CURL(26, 140) })]],
  ['eacute', 'e', () => ACUTE(206, 552)],
  ['egrave', 'e', () => GRAVE(206, 552)],
  ['ecircumflex', 'e', () => CIRC(296, 552)],
  ['edieresis', 'e', () => DIAE(216, 552)],
  ['iacute', 'i', () => ACUTE(46, 692)],
  ['igrave', 'i', () => GRAVE(46, 692)],
  ['icircumflex', 'i', () => CIRC(136, 692)],
  ['idieresis', 'i', () => [dot(70, 748, 32, 10), dot(184, 748, 32, 10)]],
  ['ntilde', 'n', () => TILDE(160, 546)],
  ['oacute', 'o', () => ACUTE(196, 552)],
  ['ograve', 'o', () => GRAVE(196, 552)],
  ['ocircumflex', 'o', () => CIRC(286, 552)],
  ['odieresis', 'o', () => DIAE(206, 552)],
  ['uacute', 'u', () => ACUTE(180, 552)],
  ['ugrave', 'u', () => GRAVE(180, 552)],
  ['ucircumflex', 'u', () => CIRC(270, 552)],
  ['udieresis', 'u', () => DIAE(190, 552)],
  ['Aacute', 'A', () => ACUTE(196, 736)],
  ['Agrave', 'A', () => GRAVE(196, 736)],
  ['Ccedilla', 'C', () => [st([[300, 34], [286, -46], [220, -120]], { w0: 50, w1: 24, curlEnd: CURL(26, 140) })]],
  ['Eacute', 'E', () => ACUTE(196, 736)],
  ['Egrave', 'E', () => GRAVE(196, 736)],
  ['Ecircumflex', 'E', () => CIRC(286, 736)],
  ['Ntilde', 'N', () => TILDE(180, 730)],
  ['Udieresis', 'U', () => DIAE(190, 734)],
  ['Oacute', 'O', () => ACUTE(240, 736)],
];
for (const [name, base, accent] of ACCENTS) {
  const baseDef = GLYPHS.get(base);
  add(name, [...baseDef.paths, ...accent()], { lower: baseDef.lower, rsb: baseDef.rsb, base });
}

/** codepoint → glyph name, in ascending codepoint order (keeps cmap compact). */
const CHARSET = [
  [0x20, 'space'], [0x21, 'exclam'], [0x22, 'quotedbl'], [0x23, 'numbersign'],
  [0x24, 'dollar'], [0x25, 'percent'], [0x26, 'ampersand'], [0x27, 'quotesingle'],
  [0x28, 'parenleft'], [0x29, 'parenright'], [0x2a, 'asterisk'], [0x2b, 'plus'],
  [0x2c, 'comma'], [0x2d, 'hyphen'], [0x2e, 'period'], [0x2f, 'slash'],
  ...[...Array(10)].map((_, i) => [0x30 + i, 'zero one two three four five six seven eight nine'.split(' ')[i]]),
  [0x3a, 'colon'], [0x3b, 'semicolon'], [0x3c, 'less'], [0x3d, 'equal'], [0x3e, 'greater'],
  [0x3f, 'question'], [0x40, 'at'],
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => [c.codePointAt(0), c]),
  [0x5b, 'bracketleft'], [0x5c, 'backslash'], [0x5d, 'bracketright'], [0x5e, 'asciicircum'],
  [0x5f, 'underscore'], [0x60, 'grave'],
  ...'abcdefghijklmnopqrstuvwxyz'.split('').map((c) => [c.codePointAt(0), c]),
  [0x7b, 'braceleft'], [0x7c, 'bar'], [0x7d, 'braceright'], [0x7e, 'asciitilde'],
  [0xc0, 'Agrave'], [0xc1, 'Aacute'], [0xc7, 'Ccedilla'], [0xc8, 'Egrave'], [0xc9, 'Eacute'],
  [0xca, 'Ecircumflex'], [0xd1, 'Ntilde'], [0xd3, 'Oacute'], [0xdc, 'Udieresis'],
  [0xe0, 'agrave'], [0xe1, 'aacute'], [0xe2, 'acircumflex'], [0xe4, 'adieresis'],
  [0xe7, 'ccedilla'], [0xe8, 'egrave'], [0xe9, 'eacute'], [0xea, 'ecircumflex'], [0xeb, 'edieresis'],
  [0xed, 'iacute'], [0xec, 'igrave'], [0xee, 'icircumflex'], [0xef, 'idieresis'],
  [0xf1, 'ntilde'], [0xf3, 'oacute'], [0xf2, 'ograve'], [0xf4, 'ocircumflex'], [0xf6, 'odieresis'],
  [0xfa, 'uacute'], [0xf9, 'ugrave'], [0xfb, 'ucircumflex'], [0xfc, 'udieresis'],
].sort((a, b) => a[0] - b[0]);

/* Extra glyphs used by the charset but not defined above: build them here so the
   generator stays data-driven (dollar, asciicircum, grave, bar, asciitilde,
   zero…nine aliases, and the uppercase composites without accents). */
add('space', [], { advance: 300, lsb: 0 });
add('dollar', [
  st([[112, 578], [214, 688], [358, 672], [400, 540], [280, 400], [140, 288], [150, 140], [296, 40], [452, 96]], {
    w0: 50, w1: 50, curlStart: CURL(34, 130), curlEnd: CURL(36, -140), suckers: [0.94],
  }),
  st([[296, 720], [296, 380], [296, 0]], { w0: 40, w1: 40 }),
]);
add('asciicircum', [
  st([[96, 470], [200, 622], [216, 690], [232, 622], [336, 470]], { w0: 48, w1: 34, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
]);
add('grave', [st([[104, 700], [82, 604], [46, 528]], { w0: 44, w1: 28, curlEnd: CURL(24, 140) })]);
add('bar', [st([[96, 700], [96, 350], [96, -60]], { w0: 58, w1: 46, curlStart: CURL(28, 130), curlEnd: CURL(28, -140) })]);
add('asciitilde', [
  st([[42, 330], [140, 430], [250, 350], [360, 260], [462, 360]], { w0: 46, w1: 40, curlStart: CURL(26, 130), curlEnd: CURL(26, -140) }),
]);
add('zero', DIGITS[0], { rsb: 62 });
add('one', DIGITS[1], { rsb: 62 });
add('two', DIGITS[2], { rsb: 62 });
add('three', DIGITS[3], { rsb: 62 });
add('four', DIGITS[4], { rsb: 62 });
add('five', DIGITS[5], { rsb: 62 });
add('six', DIGITS[6], { rsb: 62 });
add('seven', DIGITS[7], { rsb: 62 });
add('eight', DIGITS[8], { rsb: 62 });
add('nine', DIGITS[9], { rsb: 62 });

// Every charset entry must resolve to a definition
for (const [cp, name] of CHARSET) {
  if (!GLYPHS.has(name)) throw new Error(`missing glyph definition: ${name} (U+${cp.toString(16)})`);
}

/* ── Style presets ────────────────────────────────────────────────────── */
const VOID_STYLE = { w: 1, curl: 1, suck: true, scale: 1 };
const SIGIL_STYLE = { w: 0.74, curl: 0.22, suck: false, scale: 1 };
const SIGIL_SMALLCAP = { w: 0.74, curl: 0.22, suck: false, scale: 0.78 };

/* ══════════════════════════════════════════════════════════════════════════
   6. sfnt writer
   ══════════════════════════════════════════════════════════════════════════ */

const pad4 = (buf) => {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
};

class Writer {
  constructor() { this.chunks = []; this.length = 0; }
  u8(v) { const b = Buffer.alloc(1); b.writeUInt8(v & 0xff); return this.push(b); }
  i8(v) { const b = Buffer.alloc(1); b.writeInt8(v); return this.push(b); }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff); return this.push(b); }
  i16(v) { const b = Buffer.alloc(2); b.writeInt16BE(v); return this.push(b); }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return this.push(b); }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32BE(v); return this.push(b); }
  fixed(v) { this.u32(Math.round(v * 65536)); return this; }
  tag(s) { const b = Buffer.alloc(4); b.write(s, 0, 'latin1'); return this.push(b); }
  push(b) { this.chunks.push(b); this.length += b.length; return this; }
  bytes() { return Buffer.concat(this.chunks, this.length); }
}

function checksum(buf) {
  const b = pad4(buf);
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) sum = (sum + b.readUInt32BE(i)) >>> 0;
  return sum >>> 0;
}

/** Encode glyf points with flags + short/byte deltas + repeat compression. */
function encodeGlyph(glyph) {
  const contours = glyph.contours;
  if (!contours.length) return Buffer.alloc(0);
  const flat = [];
  for (const c of contours) for (const p of c.pts) flat.push(p);
  const xs = flat.map((p) => Math.round(p.x));
  const ys = flat.map((p) => Math.round(p.y));
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const yMin = Math.min(...ys), yMax = Math.max(...ys);

  const w = new Writer();
  w.i16(contours.length);
  w.i16(xMin); w.i16(yMin); w.i16(xMax); w.i16(yMax);
  let idx = -1;
  for (const c of contours) { idx += c.pts.length; w.u16(idx); }
  w.u16(0); // instructionLength

  // flags + coordinate streams
  const flags = [], xBytes = [], yBytes = [];
  let px = 0, py = 0;
  for (let i = 0; i < flat.length; i++) {
    let f = 0x01; // on-curve
    const dx = xs[i] - px, dy = ys[i] - py;
    px = xs[i]; py = ys[i];
    if (dx === 0) f |= 0x10;
    else if (dx > -256 && dx < 256) { f |= 0x02; if (dx > 0) f |= 0x10; xBytes.push(Math.abs(dx)); }
    else { const b = Buffer.alloc(2); b.writeInt16BE(dx); xBytes.push(b); }
    if (dy === 0) f |= 0x20;
    else if (dy > -256 && dy < 256) { f |= 0x04; if (dy > 0) f |= 0x20; yBytes.push(Math.abs(dy)); }
    else { const b = Buffer.alloc(2); b.writeInt16BE(dy); yBytes.push(b); }
    flags.push(f);
  }
  // flag run-length compression
  for (let i = 0; i < flags.length;) {
    let run = 1;
    while (i + run < flags.length && flags[i + run] === flags[i] && run < 256) run++;
    if (run > 1) { w.u8(flags[i] | 0x08); w.u8(run - 1); } else w.u8(flags[i]);
    i += run;
  }
  for (const xb of xBytes) typeof xb === 'number' ? w.u8(xb) : w.push(xb);
  for (const yb of yBytes) typeof yb === 'number' ? w.u8(yb) : w.push(yb);
  return w.bytes();
}

/** cmap format 4 from sorted (codepoint → glyphId). */
function buildCmapFmt4(map) {
  const cps = [...map.keys()].sort((a, b) => a - b);
  const segs = [];
  let start = cps[0], prev = cps[0], delta = map.get(cps[0]) - cps[0];
  for (let i = 1; i < cps.length; i++) {
    const cp = cps[i];
    const d = map.get(cp) - cp;
    if (cp === prev + 1 && d === delta) { prev = cp; continue; }
    segs.push({ start, end: prev, delta });
    start = cp; prev = cp; delta = d;
  }
  segs.push({ start, end: prev, delta });
  segs.push({ start: 0xffff, end: 0xffff, delta: 1 });

  const segCount = segs.length;
  const segCountX2 = segCount * 2;
  const body = new Writer();
  body.u16(segCountX2);
  const searchRange = 2 * 2 ** Math.floor(Math.log2(segCount));
  body.u16(searchRange);
  body.u16(Math.log2(segCount) | 0);
  body.u16(segCountX2 - searchRange);
  for (const s of segs) body.u16(s.end);
  body.u16(0); // reservedPad
  for (const s of segs) body.u16(s.start);
  for (const s of segs) body.i16(((s.delta % 65536) + 65536) % 65536 > 32767 ? ((s.delta + 32768) % 65536) - 32768 : s.delta);
  for (let i = 0; i < segCount; i++) body.u16(0); // idRangeOffset

  const sub = new Writer();
  sub.u16(4);
  sub.u16(6 + body.length); // length: format+length+language header + body
  sub.u16(0);
  sub.push(body.bytes());

  const header = new Writer();
  header.u16(0); // version
  header.u16(2); // numTables
  header.u16(3); header.u16(1); header.u32(20);
  header.u16(0); header.u16(3); header.u32(20);
  return Buffer.concat([header.bytes(), sub.bytes()]);
}

/** name table with Macintosh + Windows records. */
function buildNameTable(names) {
  const records = [];
  const strings = [];
  const push = (platformID, encodingID, languageID, nameID, text) => {
    let buf;
    if (platformID === 3) {
      buf = Buffer.from(text, 'utf16le');
      buf.swap16();
    } else {
      buf = Buffer.from(text, 'latin1');
    }
    records.push({ platformID, encodingID, languageID, nameID, length: buf.length, offset: 0 });
    strings.push(buf);
  };
  const w = (id, text) => { push(3, 1, 0x409, id, text); push(1, 0, 0, id, text); };
  w(1, names.family);
  w(2, names.subfamily);
  w(3, names.unique);
  w(4, names.full);
  w(5, names.version);
  w(6, names.postscript);
  w(16, names.family);
  w(17, names.subfamily);

  // sort records by platform, encoding, language, nameID
  const order = records.map((r, i) => ({ r, i })).sort((a, b) =>
    a.r.platformID - b.r.platformID || a.r.encodingID - b.r.encodingID ||
    a.r.languageID - b.r.languageID || a.r.nameID - b.r.nameID);
  const sorted = order.map((o) => records[o.i]);
  const sortedStrings = order.map((o) => strings[o.i]);

  let offset = 0;
  const stringData = [];
  for (let i = 0; i < sorted.length; i++) {
    sorted[i].offset = offset;
    stringData.push(sortedStrings[i]);
    offset += sortedStrings[i].length;
  }

  const w2 = new Writer();
  w2.u16(0); // format
  w2.u16(sorted.length);
  w2.u16(6 + sorted.length * 12);
  for (const r of sorted) {
    w2.u16(r.platformID); w2.u16(r.encodingID); w2.u16(r.languageID);
    w2.u16(r.nameID); w2.u16(r.length); w2.u16(r.offset);
  }
  for (const s of stringData) w2.push(s);
  return w2.bytes();
}

/** post table version 2.0 with real glyph names. */
function buildPostTable(glyphNames) {
  const w = new Writer();
  w.u32(0x00020000);
  w.i32(0);        // italicAngle
  w.i16(-100);     // underlinePosition
  w.i16(70);       // underlineThickness
  w.u32(0);        // isFixedPitch
  w.u32(0); w.u32(0); w.u32(0); w.u32(0);
  w.u16(glyphNames.length);
  for (let i = 0; i < glyphNames.length; i++) w.u16(258 + i);
  for (const n of glyphNames) {
    const b = Buffer.from(n, 'latin1');
    w.u8(b.length);
    w.push(b);
  }
  return w.bytes();
}

/** Assemble a complete sfnt from built glyphs. */
function buildSfnt(familyName, styleName, glyphs) {
  const numGlyphs = glyphs.length;
  const glyphBufs = glyphs.map(encodeGlyph);

  // loca + glyf
  const locaOffsets = [0];
  let glyfLen = 0;
  for (const b of glyphBufs) {
    const padded = pad4(b);
    glyfLen += padded.length;
    locaOffsets.push(glyfLen);
  }
  const glyfParts = glyphBufs.map((b) => pad4(b));
  const glyfTable = Buffer.concat(glyfParts, glyfLen);
  const locaW = new Writer();
  for (const o of locaOffsets) locaW.u32(o);
  const locaTable = locaW.bytes();

  // hmtx
  const hmtxW = new Writer();
  // hhea aggregates are taken over ink-bearing glyphs (space has no outline)
  let advanceWidthMax = 0, minLsb = Infinity, minRsb = Infinity, xMaxExtent = 0;
  for (const g of glyphs) {
    hmtxW.u16(g.advance);
    hmtxW.i16(g.lsb);
    advanceWidthMax = Math.max(advanceWidthMax, g.advance);
    if (!g.bbox) continue;
    minLsb = Math.min(minLsb, g.lsb);
    minRsb = Math.min(minRsb, g.advance - g.bbox.maxX);
    xMaxExtent = Math.max(xMaxExtent, g.bbox.maxX);
  }
  if (!Number.isFinite(minLsb)) minLsb = 0;
  if (!Number.isFinite(minRsb)) minRsb = 0;
  const hmtxTable = hmtxW.bytes();

  // global bbox + point/contour maxima
  let xMin = 0, yMin = 0, xMax = 0, yMax = 0, first = true;
  let maxPoints = 0, maxContours = 0;
  for (const g of glyphs) {
    if (!g.bbox) continue;
    if (first) { xMin = g.bbox.minX; yMin = g.bbox.minY; xMax = g.bbox.maxX; yMax = g.bbox.maxY; first = false; }
    else {
      xMin = Math.min(xMin, g.bbox.minX); yMin = Math.min(yMin, g.bbox.minY);
      xMax = Math.max(xMax, g.bbox.maxX); yMax = Math.max(yMax, g.bbox.maxY);
    }
    maxContours = Math.max(maxContours, g.contours.length);
    maxPoints = Math.max(maxPoints, g.contours.reduce((s, c) => s + c.pts.length, 0));
  }

  // head
  const headW = new Writer();
  headW.u32(0x00010000);
  headW.u32(0x00010000); // fontRevision 1.0
  headW.u32(0);          // checkSumAdjustment (patched later)
  headW.u32(0x5f0f3cf5);
  headW.u16(0x000b);     // flags: baseline@0, lsb@0, integer ppem
  headW.u16(UPM);
  headW.u32(0); headW.u32(CREATED_SECS + 2082844800); // created (1904 epoch)
  headW.u32(0); headW.u32(CREATED_SECS + 2082844800); // modified
  headW.i16(xMin); headW.i16(yMin); headW.i16(xMax); headW.i16(yMax);
  headW.u16(0); // macStyle
  headW.u16(8); // lowestRecPPEM
  headW.u16(2); // fontDirectionHint
  headW.u16(1); // indexToLocFormat: long
  headW.u16(0); // glyphDataFormat
  const headTable = headW.bytes();

  // hhea
  const hheaW = new Writer();
  hheaW.u32(0x00010000);
  hheaW.i16(HHEA_ASC); hheaW.i16(HHEA_DESC); hheaW.i16(HHEA_GAP);
  hheaW.u16(advanceWidthMax);
  hheaW.i16(minLsb); hheaW.i16(minRsb); hheaW.i16(xMaxExtent);
  hheaW.i16(1); hheaW.i16(0); hheaW.i16(0);
  hheaW.u32(0); hheaW.u32(0); // reserved
  hheaW.u16(0);              // metricDataFormat
  hheaW.u16(numGlyphs);      // numberOfHMetrics
  const hheaTable = hheaW.bytes();

  // maxp
  const maxpW = new Writer();
  maxpW.u32(0x00010000);
  maxpW.u16(numGlyphs);
  maxpW.u16(maxPoints);
  maxpW.u16(maxContours);
  maxpW.u16(0); // maxCompositePoints
  maxpW.u16(0); // maxCompositeContours
  maxpW.u16(2); // maxZones
  maxpW.u16(0); maxpW.u16(0); maxpW.u16(0); maxpW.u16(0); maxpW.u16(0);
  maxpW.u16(0); maxpW.u16(0); maxpW.u16(0);
  const maxpTable = maxpW.bytes();

  // OS/2 (version 4)
  const cmapMap = new Map();
  glyphs.forEach((g, i) => { if (g.codepoint != null) cmapMap.set(g.codepoint, i); });
  const firstCp = Math.min(...cmapMap.keys());
  const lastCp = Math.max(...cmapMap.keys());
  let totalAdv = 0, counted = 0;
  for (const g of glyphs) { if (g.codepoint != null) { totalAdv += g.advance; counted++; } }
  const os2W = new Writer();
  os2W.u16(4);
  os2W.i16(Math.round(totalAdv / counted));
  os2W.u16(400);
  os2W.u16(5);
  os2W.u16(0);
  os2W.i16(650); os2W.i16(600); os2W.i16(0); os2W.i16(75);
  os2W.i16(650); os2W.i16(600); os2W.i16(0); os2W.i16(350);
  os2W.i16(70); os2W.i16(300);
  os2W.i16(0);
  os2W.push(Buffer.from([2, 0, 5, 0, 0, 0, 0, 0, 0, 0]));
  os2W.u32(0x00000001); // Basic Latin
  os2W.u32(0x00000000);
  os2W.u32(0x00000000);
  os2W.u32(0x00000000);
  os2W.push(Buffer.from('ATLS', 'latin1'));
  os2W.u16(0x0040); // fsSelection: REGULAR
  os2W.u16(firstCp);
  os2W.u16(lastCp);
  os2W.i16(TYPO_ASC); os2W.i16(TYPO_DESC); os2W.i16(TYPO_GAP);
  os2W.u16(WIN_ASC); os2W.u16(WIN_DESC);
  os2W.u32(1); // Latin 1 code page
  os2W.u32(0);
  os2W.i16(XH);
  os2W.i16(CAP);
  os2W.u16(0);
  os2W.u16(32);
  os2W.u16(1);
  const os2Table = os2W.bytes();

  const cmapTable = buildCmapFmt4(cmapMap);
  const nameTable = buildNameTable({
    family: familyName,
    subfamily: styleName,
    unique: `${familyName} ${styleName} 1.000 ATLAS`,
    full: `${familyName} ${styleName}`,
    version: 'Version 1.000',
    postscript: `${familyName.replace(/\s+/g, '')}-${styleName}`,
  });
  const postTable = buildPostTable(glyphs.map((g) => g.name));

  const tables = [
    { tag: 'OS/2', data: os2Table },
    { tag: 'cmap', data: cmapTable },
    { tag: 'glyf', data: glyfTable },
    { tag: 'head', data: headTable },
    { tag: 'hhea', data: hheaTable },
    { tag: 'hmtx', data: hmtxTable },
    { tag: 'loca', data: locaTable },
    { tag: 'maxp', data: maxpTable },
    { tag: 'name', data: nameTable },
    { tag: 'post', data: postTable },
  ].sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  const numTables = tables.length;
  const headerSize = 12 + numTables * 16;
  let offset = headerSize;
  for (const t of tables) {
    const padded = pad4(t.data);
    t.padded = padded;
    t.offset = offset;
    t.length = t.data.length;
    t.checksum = checksum(padded);
    offset += padded.length;
  }
  const total = offset;

  const out = Buffer.alloc(total);
  out.writeUInt32BE(0x00010000, 0);
  out.writeUInt16BE(numTables, 4);
  const sr = 16 * 2 ** Math.floor(Math.log2(numTables));
  out.writeUInt16BE(sr, 6);
  out.writeUInt16BE(Math.log2(numTables) | 0, 8);
  out.writeUInt16BE(numTables * 16 - sr, 10);
  let dirOff = 12;
  for (const t of tables) {
    out.write(t.tag, dirOff, 'latin1');
    out.writeUInt32BE(t.checksum, dirOff + 4);
    out.writeUInt32BE(t.offset, dirOff + 8);
    out.writeUInt32BE(t.length, dirOff + 12);
    dirOff += 16;
  }
  for (const t of tables) t.padded.copy(out, t.offset);

  // checkSumAdjustment over the finished file
  const fileSum = checksum(out);
  const adjustment = (0xb1b0afba - fileSum) >>> 0;
  const headRec = tables.find((t) => t.tag === 'head');
  out.writeUInt32BE(adjustment, headRec.offset + 8);

  return out;
}

/** WOFF 1.0 wrapper around a finished sfnt buffer. */
function buildWoff(sfnt) {
  const numTables = sfnt.readUInt16BE(4);
  const entries = [];
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const rec = {
      tag: sfnt.toString('latin1', off, off + 4),
      checksum: sfnt.readUInt32BE(off + 4),
      offset: sfnt.readUInt32BE(off + 8),
      length: sfnt.readUInt32BE(off + 12),
    };
    rec.data = sfnt.subarray(rec.offset, rec.offset + rec.length);
    let comp = deflateSync(rec.data, { level: 9 });
    if (comp.length >= rec.data.length) comp = rec.data;
    rec.comp = comp;
    entries.push(rec);
  }
  entries.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  const headerSize = 44 + numTables * 20;
  let offset = headerSize;
  for (const e of entries) {
    const pad = (4 - (offset % 4)) % 4;
    e.offset = offset + pad;
    offset = e.offset + e.comp.length;
    const tail = (4 - (offset % 4)) % 4;
    offset += tail;
  }
  const woffLen = offset;
  const out = Buffer.alloc(woffLen);
  out.write('wOFF', 0, 'latin1');
  out.writeUInt32BE(sfnt.readUInt32BE(0), 4); // flavor
  out.writeUInt32BE(woffLen, 8);
  out.writeUInt16BE(numTables, 12);
  out.writeUInt16BE(0, 14);
  out.writeUInt32BE(sfnt.length, 16);
  out.writeUInt16BE(1, 20); // majorVersion
  out.writeUInt16BE(0, 22); // minorVersion
  out.writeUInt32BE(0, 24); // metaOffset
  out.writeUInt32BE(0, 28); // metaLength
  out.writeUInt32BE(0, 32); // metaOrigLength
  out.writeUInt32BE(0, 36); // privOffset
  out.writeUInt32BE(0, 40); // privLength

  let dirOff = 44;
  for (const e of entries) {
    out.write(e.tag, dirOff, 'latin1');
    out.writeUInt32BE(e.offset, dirOff + 4);
    out.writeUInt32BE(e.comp.length, dirOff + 8);
    out.writeUInt32BE(e.data.length, dirOff + 12);
    out.writeUInt32BE(e.checksum, dirOff + 16);
    dirOff += 20;
    e.comp.copy(out, e.offset);
  }
  return out;
}

/* ══════════════════════════════════════════════════════════════════════════
   7. Build both faces
   ══════════════════════════════════════════════════════════════════════════ */

/** Map a charset entry to a rendered glyph for the requested face. */
function buildFace(face, familyName, styleName) {
  const glyphs = [];
  // .notdef first (gid 0): a rectangle ring
  const notdefDef = {
    name: '.notdef',
    paths: [ring(230, 330, 200, 260, 90)],
    rsb: 70,
  };
  glyphs.push({ name: '.notdef', codepoint: null, ...buildGlyph(notdefDef, VOID_STYLE) });

  for (const [cp, name] of CHARSET) {
    const def = GLYPHS.get(name);
    let paths = def.paths;
    let style = face === 'void' ? VOID_STYLE : SIGIL_STYLE;
    let opts = { ...def };
    if (face === 'sigil') {
      // small caps: lowercase codepoints use the capital skeleton, scaled
      if (cp >= 0x61 && cp <= 0x7a) {
        const capName = name.toUpperCase();
        const capDef = GLYPHS.get(capName);
        paths = capDef.paths;
        style = SIGIL_SMALLCAP;
      } else if (def.base) {
        // accented lowercase: capital skeleton + the accent built for the base
        const capDef = GLYPHS.get(def.base.toUpperCase());
        const lowerDef = GLYPHS.get(def.base);
        if (capDef && lowerDef) {
          // accented lowercase: capital skeleton + accent, both at small-cap size.
          // The accent keeps its x-height position, so pre-scale it by 1/scale.
          const accent = def.paths
            .slice(lowerDef.paths.length)
            .map((p) => ({ ...p, scale: 1 / SIGIL_SMALLCAP.scale }));
          paths = [...capDef.paths, ...accent];
          style = SIGIL_SMALLCAP;
        }
      }
    }
    const built = buildGlyph({ ...opts, paths }, style);
    glyphs.push({ name, codepoint: cp, ...built });
  }
  const sfnt = buildSfnt(familyName, styleName, glyphs);
  const woff = buildWoff(sfnt);
  return { sfnt, woff, glyphs, familyName, styleName };
}

/* ══════════════════════════════════════════════════════════════════════════
   8. Verification — independent re-parse of the produced bytes
   ══════════════════════════════════════════════════════════════════════════ */

function readTable(buf, tag) {
  const numTables = buf.readUInt16BE(4);
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    if (buf.toString('latin1', off, off + 4) === tag) {
      const cs = buf.readUInt32BE(off + 4);
      const to = buf.readUInt32BE(off + 8);
      const tl = buf.readUInt32BE(off + 12);
      return { checksum: cs, offset: to, length: tl, data: buf.subarray(to, to + tl) };
    }
  }
  return null;
}

function verifySfnt(buf, expected) {
  const errors = [];
  const notes = [];
  const fail = (m) => errors.push(m);

  if (buf.readUInt32BE(0) !== 0x00010000) fail('sfnt version is not 1.0 (0x00010000)');
  const numTables = buf.readUInt16BE(4);
  const sr = buf.readUInt16BE(6);
  const es = buf.readUInt16BE(8);
  const rs = buf.readUInt16BE(10);
  if (sr + rs !== numTables * 16 || 2 ** es * 16 !== sr) fail('sfnt searchRange/entrySelector/rangeShift inconsistent');

  // table directory: sorted, in-bounds, non-overlapping, checksums valid
  const recs = [];
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = buf.toString('latin1', off, off + 4);
    const rec = {
      tag,
      checksum: buf.readUInt32BE(off + 4),
      offset: buf.readUInt32BE(off + 8),
      length: buf.readUInt32BE(off + 12),
    };
    if (rec.offset % 4 !== 0) fail(`table ${tag} offset ${rec.offset} not 4-byte aligned`);
    if (rec.offset + rec.length > buf.length) fail(`table ${tag} runs past end of file`);
    if (i > 0 && recs[i - 1].tag >= tag) fail(`table directory not sorted at ${tag}`);
    recs.push(rec);
  }
  for (let i = 1; i < recs.length; i++) {
    const prev = recs[i - 1], cur = recs[i];
    if (prev.offset + prev.length > cur.offset) fail(`tables ${prev.tag}/${cur.tag} overlap`);
  }
  const head = readTable(buf, 'head');
  if (!head) { fail('no head table'); return { errors, notes }; }
  for (const rec of recs) {
    const data = buf.subarray(rec.offset, rec.offset + rec.length);
    const sum = rec.tag === 'head'
      ? checksum(Buffer.concat([data.subarray(0, 8), Buffer.alloc(4), data.subarray(12)]))
      : checksum(data);
    if (sum !== rec.checksum) fail(`table ${rec.tag} checksum mismatch: stored ${rec.checksum.toString(16)} computed ${sum.toString(16)}`);
  }

  // head
  if (head.data.readUInt32BE(12) !== 0x5f0f3cf5) fail('head magicNumber wrong');
  const upm = head.data.readUInt16BE(18);
  if (upm !== UPM) fail(`head unitsPerEm ${upm} != ${UPM}`);
  const indexToLocFormat = head.data.readUInt16BE(50);
  if (indexToLocFormat !== 1) fail('expected long loca');
  const headMinX = head.data.readInt16BE(36), headMinY = head.data.readInt16BE(38);
  const headMaxX = head.data.readInt16BE(40), headMaxY = head.data.readInt16BE(42);

  // checkSumAdjustment: the finished file must sum to 0xB1B0AFBA
  const total = checksum(buf);
  if (total !== 0xb1b0afba) fail(`checkSumAdjustment invalid: file sums to ${total.toString(16)}`);
  const adjStored = head.data.readUInt32BE(8);
  if (adjStored === 0) fail('checkSumAdjustment is zero');

  // maxp
  const maxp = readTable(buf, 'maxp');
  const numGlyphs = maxp.data.readUInt16BE(4);
  if (numGlyphs !== expected.glyphCount) fail(`numGlyphs ${numGlyphs} != expected ${expected.glyphCount}`);

  // hhea / hmtx
  const hhea = readTable(buf, 'hhea');
  const asc = hhea.data.readInt16BE(4), desc = hhea.data.readInt16BE(6);
  if (!(asc > 0 && desc < 0)) fail(`hhea ascent/descent not sane: ${asc}/${desc}`);
  if (asc < CAP) fail('hhea ascender below cap height');
  const numberOfHMetrics = hhea.data.readUInt16BE(34);
  if (numberOfHMetrics !== numGlyphs) fail('expected one hMetric per glyph');
  const hmtx = readTable(buf, 'hmtx');
  const advances = [];
  for (let i = 0; i < numberOfHMetrics; i++) {
    const a = hmtx.data.readUInt16BE(i * 4);
    advances.push(a);
    if (a <= 0) fail(`glyph ${i} advance is ${a}`);
  }

  // hhea aggregates must agree with hmtx + glyf
  const maxAdv = Math.max(...advances);
  if (hhea.data.readUInt16BE(10) !== maxAdv) fail(`hhea.advanceWidthMax ${hhea.data.readUInt16BE(10)} != ${maxAdv}`);

  // loca / glyf
  const loca = readTable(buf, 'loca');
  const glyf = readTable(buf, 'glyf');
  const offsets = [];
  for (let i = 0; i <= numGlyphs; i++) offsets.push(loca.data.readUInt32BE(i * 4));
  if (offsets[offsets.length - 1] !== glyf.length) fail('loca end does not match glyf length');
  for (let i = 1; i <= numGlyphs; i++) if (offsets[i] < offsets[i - 1]) fail(`loca not monotonic at ${i}`);

  let gMinX = Infinity, gMinY = Infinity, gMaxX = -Infinity, gMaxY = -Infinity;
  let totalPoints = 0, minRsbSeen = Infinity, minLsbSeen = Infinity;
  for (let gid = 0; gid < numGlyphs; gid++) {
    const start = offsets[gid], end = offsets[gid + 1];
    if (end === start) continue; // empty glyph (space)
    const d = glyf.data.subarray(start, end);
    const nContours = d.readInt16BE(0);
    const bx0 = d.readInt16BE(2), by0 = d.readInt16BE(4), bx1 = d.readInt16BE(6), by1 = d.readInt16BE(8);
    if (nContours < 0) { fail(`glyph ${gid} unexpectedly composite`); continue; }
    if (bx1 < bx0 || by1 < by0) fail(`glyph ${gid} inverted bbox`);
    const endPts = [];
    for (let c = 0; c < nContours; c++) endPts.push(d.readUInt16BE(10 + c * 2));
    if (endPts.length && endPts[endPts.length - 1] !== endPts.length - 1 && endPts[endPts.length - 1] < nContours - 1) {
      fail(`glyph ${gid} bad endPtsOfContours`);
    }
    for (let c = 1; c < endPts.length; c++) if (endPts[c] <= endPts[c - 1]) fail(`glyph ${gid} endPts not increasing`);
    const nPoints = endPts[nContours - 1] + 1;
    totalPoints += nPoints;
    let p = 10 + nContours * 2;
    const instrLen = d.readUInt16BE(p); p += 2 + instrLen;
    // flags
    const flags = [];
    while (flags.length < nPoints) {
      const f = d.readUInt8(p++);
      flags.push(f & ~0x08);
      if (f & 0x08) { const rep = d.readUInt8(p++); for (let r = 0; r < rep; r++) flags.push(f & ~0x08); }
    }
    if (flags.length !== nPoints) fail(`glyph ${gid} flag count ${flags.length} != points ${nPoints}`);
    // coordinates
    let x = 0, y = 0, mx = -Infinity, mnx = Infinity, mxy = -Infinity, mny = Infinity;
    for (const f of flags) {
      if (f & 0x02) { const v = d.readUInt8(p++); x += f & 0x10 ? v : -v; }
      else if (!(f & 0x10)) { x += d.readInt16BE(p); p += 2; }
      mx = Math.max(mx, x); mnx = Math.min(mnx, x);
    }
    for (const f of flags) {
      if (f & 0x04) { const v = d.readUInt8(p++); y += f & 0x20 ? v : -v; }
      else if (!(f & 0x20)) { y += d.readInt16BE(p); p += 2; }
      mxy = Math.max(mxy, y); mny = Math.min(mny, y);
    }
    if (p > d.length) fail(`glyph ${gid} coordinate stream overruns glyph data`);
    if (mnx !== bx0 || mxy !== by1 || mx !== bx1 || mny !== by0) {
      fail(`glyph ${gid} bbox ${bx0},${by0},${bx1},${by1} != computed ${mnx},${mny},${mx},${mxy}`);
    }
    const adv = advances[gid];
    const lsb = hmtx.data.readInt16BE(gid * 4 + 2);
    if (lsb !== bx0) fail(`glyph ${gid} hmtx lsb ${lsb} != xMin ${bx0}`);
    if (bx1 > adv) fail(`glyph ${gid} ink (${bx1}) exceeds advance (${adv})`);
    // neighbours can never collide: every glyph keeps a positive right bearing
    const rsb = adv - bx1;
    if (rsb <= 0) fail(`glyph ${gid} right sidebearing ${rsb} leaves no gap`);
    minRsbSeen = Math.min(minRsbSeen, rsb);
    minLsbSeen = Math.min(minLsbSeen, lsb);
    gMinX = Math.min(gMinX, bx0); gMinY = Math.min(gMinY, by0);
    gMaxX = Math.max(gMaxX, bx1); gMaxY = Math.max(gMaxY, by1);
  }
  if (gMinX !== headMinX || gMinY !== headMinY || gMaxX !== headMaxX || gMaxY !== headMaxY) {
    fail(`head bbox ${headMinX},${headMinY},${headMaxX},${headMaxY} != computed ${gMinX},${gMinY},${gMaxX},${gMaxY}`);
  }
  if (hhea.data.readInt16BE(12) !== minLsbSeen) fail(`hhea.minLeftSideBearing ${hhea.data.readInt16BE(12)} != ${minLsbSeen}`);
  if (hhea.data.readInt16BE(14) !== minRsbSeen) fail(`hhea.minRightSideBearing ${hhea.data.readInt16BE(14)} != ${minRsbSeen}`);
  if (hhea.data.readInt16BE(16) !== gMaxX) fail(`hhea.xMaxExtent ${hhea.data.readInt16BE(16)} != ${gMaxX}`);

  // cmap: parse format 4 and check every expected mapping
  const cmap = readTable(buf, 'cmap');
  const nSub = cmap.data.readUInt16BE(2);
  let fmt4 = null;
  for (let i = 0; i < nSub; i++) {
    const pid = cmap.data.readUInt16BE(4 + i * 8);
    const eid = cmap.data.readUInt16BE(6 + i * 8);
    const subOff = cmap.data.readUInt32BE(8 + i * 8);
    const fmt = cmap.data.readUInt16BE(subOff);
    if (fmt !== 4) { fail(`cmap subtable ${pid}/${eid} is format ${fmt}, expected 4`); continue; }
    if (pid !== 3 || eid !== 1) continue;
    fmt4 = subOff;
  }
  if (fmt4 === null) { fail('no (3,1) cmap format 4 subtable'); return { errors, notes }; }
  const segCountX2 = cmap.data.readUInt16BE(fmt4 + 6);
  const segCount = segCountX2 / 2;
  const endCodes = [], startCodes = [], idDeltas = [], idRangeOffsets = [];
  for (let i = 0; i < segCount; i++) endCodes.push(cmap.data.readUInt16BE(fmt4 + 14 + i * 2));
  for (let i = 0; i < segCount; i++) startCodes.push(cmap.data.readUInt16BE(fmt4 + 16 + segCountX2 + i * 2));
  for (let i = 0; i < segCount; i++) idDeltas.push(cmap.data.readInt16BE(fmt4 + 16 + segCountX2 * 2 + i * 2));
  for (let i = 0; i < segCount; i++) idRangeOffsets.push(cmap.data.readUInt16BE(fmt4 + 16 + segCountX2 * 3 + i * 2));

  const lookup = (cp) => {
    for (let i = 0; i < segCount; i++) {
      if (cp < startCodes[i] || cp > endCodes[i]) continue;
      if (idRangeOffsets[i] === 0) {
        const gid = (cp + idDeltas[i]) & 0xffff;
        return gid === 0 ? 0 : gid;
      }
      const gi = fmt4 + 16 + segCountX2 * 3 + i * 2 + idRangeOffsets[i] + (cp - startCodes[i]) * 2;
      const gid = cmap.data.readUInt16BE(gi);
      return gid === 0 ? 0 : (gid + idDeltas[i]) & 0xffff;
    }
    return 0;
  };

  for (const [cp, gid, name] of expected.cmap) {
    const got = lookup(cp);
    if (got !== gid) fail(`cmap U+${cp.toString(16)} (${name}) maps to ${got}, expected ${gid}`);
    if (got >= numGlyphs) fail(`cmap U+${cp.toString(16)} maps beyond numGlyphs`);
  }

  // name
  const name = readTable(buf, 'name');
  const count = name.data.readUInt16BE(2);
  const stringOffset = name.data.readUInt16BE(4);
  const names = new Map();
  for (let i = 0; i < count; i++) {
    const rec = 6 + i * 12;
    const pid = name.data.readUInt16BE(rec);
    const nid = name.data.readUInt16BE(rec + 6);
    const len = name.data.readUInt16BE(rec + 8);
    const off = name.data.readUInt16BE(rec + 10);
    const raw = name.data.subarray(stringOffset + off, stringOffset + off + len);
    const text = pid === 3 ? Buffer.from(raw).swap16().toString('utf16le') : raw.toString('latin1');
    if (pid === 3) names.set(nid, text);
  }
  for (const nid of [1, 2, 4, 6]) {
    if (!names.get(nid)) fail(`name table missing nameID ${nid}`);
  }
  if (names.get(1) !== expected.family) fail(`nameID 1 is "${names.get(1)}", expected "${expected.family}"`);
  if (names.get(6) !== expected.postscript) fail(`nameID 6 is "${names.get(6)}", expected "${expected.postscript}"`);

  // post
  const post = readTable(buf, 'post');
  if (post.data.readUInt32BE(0) !== 0x00020000) fail('post table is not version 2.0');
  const postGlyphs = post.data.readUInt16BE(32);
  if (postGlyphs !== numGlyphs) fail(`post numGlyphs ${postGlyphs} != ${numGlyphs}`);

  notes.push(`tables: ${recs.map((r) => r.tag).join(' ')}`);
  notes.push(`glyphs: ${numGlyphs} (${totalPoints} points), upm ${upm}`);
  notes.push(`bbox: ${gMinX},${gMinY} → ${gMaxX},${gMaxY}`);
  notes.push(`hhea: asc ${asc} desc ${desc} advMax ${hhea.data.readUInt16BE(10)}`);
  notes.push(`sidebearings: left ≥ ${minLsbSeen}, right ≥ ${minRsbSeen} (no neighbour collisions)`);
  notes.push(`cmap (3,1) format 4 segments: ${segCount}`);
  return { errors, notes, names };
}

function verifyWoff(woff, sfnt) {
  const errors = [];
  if (woff.toString('latin1', 0, 4) !== 'wOFF') errors.push('bad WOFF signature');
  const flavor = woff.readUInt32BE(4);
  if (flavor !== 0x00010000) errors.push('woff flavor mismatch');
  const length = woff.readUInt32BE(8);
  if (length !== woff.length) errors.push(`woff length ${length} != file size ${woff.length}`);
  const numTables = woff.readUInt16BE(12);
  const totalSfntSize = woff.readUInt32BE(16);
  if (totalSfntSize !== sfnt.length) errors.push(`woff totalSfntSize ${totalSfntSize} != sfnt ${sfnt.length}`);
  let reconstructed = 0;
  for (let i = 0; i < numTables; i++) {
    const off = 44 + i * 20;
    const tag = woff.toString('latin1', off, off + 4);
    const tOff = woff.readUInt32BE(off + 4);
    const compLen = woff.readUInt32BE(off + 8);
    const origLen = woff.readUInt32BE(off + 12);
    const origCs = woff.readUInt32BE(off + 16);
    if (tOff + compLen > woff.length) { errors.push(`${tag}: WOFF table out of bounds`); continue; }
    const comp = woff.subarray(tOff, tOff + compLen);
    let data;
    try { data = compLen === origLen ? comp : inflateSync(comp); }
    catch (e) { errors.push(`${tag}: inflate failed (${e.message})`); continue; }
    if (data.length !== origLen) { errors.push(`${tag}: inflated length ${data.length} != ${origLen}`); continue; }
    const ref = readTable(sfnt, tag);
    if (!ref) { errors.push(`${tag}: missing from sfnt`); continue; }
    if (!data.equals(ref.data)) errors.push(`${tag}: WOFF payload differs from sfnt table`);
    if (checksum(tag === 'head' ? Buffer.concat([data.subarray(0, 8), Buffer.alloc(4), data.subarray(12)]) : data) !== origCs) {
      errors.push(`${tag}: origChecksum mismatch`);
    }
    reconstructed += origLen + ((4 - (origLen % 4)) % 4);
  }
  if (reconstructed + 12 + numTables * 16 !== totalSfntSize) {
    errors.push('woff reconstructed sfnt size mismatch');
  }
  return errors;
}

/* ══════════════════════════════════════════════════════════════════════════
   9. Main
   ══════════════════════════════════════════════════════════════════════════ */

function build() {
  mkdirSync(OUT_DIR, { recursive: true });
  const results = [];

  for (const [face, family, style, base] of [
    ['void', 'Tentacle Void', 'Regular', 'tentacle-void'],
    ['sigil', 'Tentacle Sigil', 'Regular', 'tentacle-sigil'],
  ]) {
    const { sfnt, woff, glyphs } = buildFace(face, family, style);
    writeFileSync(join(OUT_DIR, `${base}.ttf`), sfnt);
    writeFileSync(join(OUT_DIR, `${base}.woff`), woff);
    results.push({ face, family, style, base, sfnt, woff, glyphs });
  }

  // verify from the bytes on disk (not from memory)
  let failed = 0;
  for (const r of results) {
    const ttf = readFileSync(join(OUT_DIR, `${r.base}.ttf`));
    const woff = readFileSync(join(OUT_DIR, `${r.base}.woff`));
    const cmap = [];
    r.glyphs.forEach((g, i) => { if (g.codepoint != null) cmap.push([g.codepoint, i, g.name]); });
    const { errors, notes } = verifySfnt(ttf, {
      glyphCount: r.glyphs.length,
      cmap,
      family: r.family,
      postscript: `${r.family.replace(/\s+/g, '')}-${r.style}`,
    });
    const woffErrors = verifyWoff(woff, ttf);
    const all = [...errors, ...woffErrors];
    console.log(`\n── ${r.family} (${r.base}.ttf ${(ttf.length / 1024).toFixed(1)} KB, .woff ${(woff.length / 1024).toFixed(1)} KB)`);
    for (const n of notes) console.log(`   · ${n}`);
    if (all.length) {
      failed += all.length;
      for (const e of all) console.log(`   ✗ ${e}`);
    } else {
      console.log(`   ✓ all tables, checksums, cmap, metrics verified (${cmap.length} codepoints)`);
    }
  }
  return { results, failed };
}

function verifyOnly() {
  let failed = 0;
  for (const [base, family, style] of [
    ['tentacle-void', 'Tentacle Void', 'Regular'],
    ['tentacle-sigil', 'Tentacle Sigil', 'Regular'],
  ]) {
    const ttf = readFileSync(join(OUT_DIR, `${base}.ttf`));
    const woff = readFileSync(join(OUT_DIR, `${base}.woff`));
    const cmap = CHARSET.map(([cp, name], i) => [cp, i + 1, name]);
    const { errors, notes } = verifySfnt(ttf, {
      glyphCount: CHARSET.length + 1,
      cmap,
      family,
      postscript: `${family.replace(/\s+/g, '')}-${style}`,
    });
    const woffErrors = verifyWoff(woff, ttf);
    const all = [...errors, ...woffErrors];
    console.log(`\n── ${family} (${base}.ttf ${(ttf.length / 1024).toFixed(1)} KB, .woff ${(woff.length / 1024).toFixed(1)} KB)`);
    for (const n of notes) console.log(`   · ${n}`);
    if (all.length) { failed += all.length; for (const e of all) console.log(`   ✗ ${e}`); }
    else console.log(`   ✓ verified (${cmap.length} codepoints)`);
  }
  return failed;
}

function report(results) {
  for (const r of results) {
    console.log(`\n── ${r.family}: glyph metrics`);
    for (const g of r.glyphs) {
      const b = g.bbox;
      const box = b ? `${b.minX},${b.minY},${b.maxX},${b.maxY}` : 'empty';
      console.log(`   ${g.name.padEnd(14)} adv ${String(g.advance).padStart(4)}  lsb ${String(g.lsb).padStart(3)}  bbox ${box}`);
    }
  }
}

const args = process.argv.slice(2);
let failed = 0;
if (args.includes('--verify')) failed = verifyOnly();
else {
  const built = build();
  failed = built.failed;
  if (args.includes('--report')) report(built.results);
}
if (failed) {
  console.error(`\n✗ ${failed} verification failure(s)`);
  process.exit(1);
}
console.log('\n✓ done');
