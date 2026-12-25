/* ══════════════════════════════════════════════════════════════════
   ATLAS — MONOCHROME BIRDS
   Self-bootstrapping, zero dependencies, works from file:// and any
   static server. Fills the page with ink silhouettes: crow groups,
   gliding owls, darting sparrows, an occasional magpie, drifting
   feathers and interactive perched SVG ornaments.

   Hooks: #birdCanvas (created, z-index 2), .bird-perch (z-index 5,
   pointer-events:none), #birdSoundToggle (opt-in WebAudio, off).
   Public API: window.AtlasBirds = { burst(x, y), toggleSound(on), refresh() }
   ══════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  if (window.__atlasBirds) return;

  var doc = document;
  var root = doc.documentElement;
  var TAU = Math.PI * 2;

  /* ── tiny helpers ─────────────────────────────────────────────── */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function onMedia(mq, fn) {
    if (!mq) return;
    if (mq.addEventListener) mq.addEventListener('change', fn);
    else if (mq.addListener) mq.addListener(fn);
  }
  function store(key, value) {
    try {
      if (value === undefined) return window.localStorage.getItem(key);
      window.localStorage.setItem(key, value);
    } catch (e) { /* private mode / file:// */ }
    return null;
  }

  /* Inject birds.css when the page only loaded birds.js. Production pages
     bundle birds.css into site.min.css / chess.min.css, so an existing
     bundle counts as loaded too: injecting birds.css there would double the
     rules and add a style recalc plus a redundant request. */
  function ensureCss() {
    if (doc.querySelector('link[data-atlas-birds-css], link[href*="birds.css"], ' +
      'link[href*="site.min.css"], link[href*="chess.min.css"]')) return;
    var src = '';
    try {
      if (doc.currentScript && doc.currentScript.src) src = doc.currentScript.src;
      else {
        var s = doc.querySelector('script[src*="birds.js"]');
        if (s) src = s.src;
      }
    } catch (e) {}
    if (!src) return;
    var link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('birds.css', src).href;
    link.setAttribute('data-atlas-birds-css', '');
    (doc.head || root).appendChild(link);
  }
  ensureCss();

  var reducedQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function reduced() { return !!(reducedQuery && reducedQuery.matches); }
  /* lowPower() is read from the frame loop and every spawn, so the answer
     is cached on `state` and refreshed on init / resize / visibility /
     connection change instead of reading classList + saveData each time. */
  function lowPower() { return state.lowPower; }
  function refreshLowPower() {
    var conn = navigator.connection;
    state.lowPower = root.classList.contains('low-power') || !!(conn && conn.saveData);
  }

  /* ── state ────────────────────────────────────────────────────── */
  var state = {
    booted: false,
    canvas: null,
    ctx: null,
    w: 1, h: 1, dpr: 1,
    canvasVisible: true,
    birds: [],
    feathers: [],
    pointer: { x: -9999, y: -9999, active: false },
    pointerSmooth: { x: 0, y: 0 },
    scroll: { y: 0, ref: 0, dirty: false },
    rectsDirty: true, sortDirty: true,
    lowPower: false,
    sparrowAt: 0,
    palette: { dark: false, ink: '#0a0a0a', bone: '#efefef', rim: 'rgba(255,255,255,.55)', rimAlpha: .28 },
    raf: 0,
    running: false,
    lastFrame: 0,
    legacyCrow: false,
    burstAt: 0,
    headsMoved: false,
    /* last pointer position the perch heads were synced to */
    headsX: -1, headsY: -1
  };

  var perches = [];
  var perchObserver = null;
  var canvasObserver = null;
  var rectSyncTimer = 0;
  var soundOn = false;
  var audioCtx = null;
  var musicNodes = [];

  /* ── palette ──────────────────────────────────────────────────── */
  function readPalette() {
    var dark = root.dataset.theme === 'dark';
    var ink = '', panel = '';
    try {
      var cs = getComputedStyle(root);
      ink = (cs.getPropertyValue('--ink') || '').trim();
      panel = (cs.getPropertyValue('--panel') || '').trim();
    } catch (e) {}
    if (!ink) ink = dark ? '#f2f2f2' : '#0a0a0a';
    if (!panel) panel = dark ? '#111111' : '#efefef';
    return {
      dark: dark,
      ink: ink,
      bone: panel,
      rim: dark ? 'rgba(176, 202, 232, .55)' : 'rgba(250, 250, 250, .5)',
      rimAlpha: dark ? .5 : .26
    };
  }

  /* ── silhouette drawing (unit space: bird faces +X, wings toward -Y) ──
     Every silhouette is written once as a `shape(pathSink)` builder. At load
     each one is baked into a Path2D, so the frame loop only issues fill() /
     stroke() against an existing path instead of re-issuing hundreds of
     curve commands per bird per frame. Without Path2D the same builder runs
     on the live context, so nothing changes for a browser that lacks it. */
  var hasPath2D = typeof Path2D === 'function';

  function bake(shape) {
    if (!hasPath2D) return null;
    var p = new Path2D();
    shape(p);
    return p;
  }

  /* fill a baked path, or build it on the context when Path2D is missing */
  function fillBaked(g, path, shape) {
    if (path) { g.fill(path); return; }
    g.beginPath();
    shape(g);
    g.fill();
  }

  function crowWingShape(g, L, flex) {
    var f = flex || 0;
    g.moveTo(0.14, 0.04);
    g.bezierCurveTo(0.17, -L * 0.34, 0.12 + f * 0.06, -L * 0.76, 0.02 + f * 0.10, -L);
    var fingers = 5;
    for (var i = 0; i < fingers; i++) {
      var t = i / fingers;
      var y0 = -L * (0.985 - t * 0.66);
      var y1 = -L * (0.915 - t * 0.66);
      var bx = -0.02 - t * 0.13;
      var tx = bx - 0.13 - t * 0.08 + f * 0.03;
      var ty = y1 + f * L * (0.05 + t * 0.03);
      g.quadraticCurveTo(bx - 0.07, y0 + f * L * 0.03, tx, ty);
      g.quadraticCurveTo(bx - 0.02, ty + L * 0.055, bx + 0.045, ty + L * 0.035);
    }
    g.quadraticCurveTo(-0.30, -L * 0.24, -0.21, -L * 0.05);
    g.quadraticCurveTo(-0.19, 0.02, -0.16, 0.06);
    g.closePath();
  }

  function owlWingShape(g, L, flex) {
    var f = flex || 0;
    g.moveTo(0.18, 0.06);
    g.bezierCurveTo(0.21, -L * 0.34, 0.13 + f * 0.05, -L * 0.70, -0.02 + f * 0.08, -L * 0.95);
    var fingers = 4;
    for (var i = 0; i < fingers; i++) {
      var t = i / fingers;
      var y0 = -L * (1.0 - t * 0.42);
      var y1 = -L * (0.94 - t * 0.42);
      var bx = -0.06 - t * 0.14;
      var tx = bx - 0.16 - t * 0.07 + f * 0.03;
      var ty = y1 + f * L * (0.04 + t * 0.02);
      g.quadraticCurveTo(bx - 0.09, y0, tx, ty);
      g.quadraticCurveTo(bx - 0.03, ty + L * 0.075, bx + 0.05, ty + L * 0.04);
    }
    g.quadraticCurveTo(-0.46, -L * 0.30, -0.30, -L * 0.12);
    g.quadraticCurveTo(-0.22, -L * 0.03, -0.14, 0.06);
    g.closePath();
  }

  /* Wings are the heaviest path in the scene — two per bird, a dozen curves
     each — and their outline depends only on the wing family, its unit
     length and a flex value in [-1,1]. Both are sampled once into FLEX_STEPS
     buckets, so a wing costs one array index and one fill; at this step the
     worst deviation is a 0.008 unit control point, ~0.5px on the largest
     wing and invisible on a silhouette at 24fps. */
  var FLEX_STEPS = 13;

  function wingBuckets(shape, L) {
    if (!hasPath2D) return null;
    var set = [];
    for (var i = 0; i < FLEX_STEPS; i++) {
      var p = new Path2D();
      shape(p, L, (i / (FLEX_STEPS - 1)) * 2 - 1);
      set.push(p);
    }
    return set;
  }

  /* One hoisted, read-only descriptor per wing variant in the scene: the
     angular constants are resolved here instead of per frame, and the flex
     buckets hang off the descriptor so the loop indexes an array. */
  function wingOpts(shape, L, o) {
    o = o || {};
    return {
      shape: shape,
      L: L,
      baseAngle: o.baseAngle == null ? 0.50 : o.baseAngle,
      amp: o.amp == null ? 1.42 : o.amp,
      squash: o.squash == null ? 0.34 : o.squash,
      rim: !!o.rim,
      patch: !!o.patch,
      buckets: wingBuckets(shape, L)
    };
  }

  var WING_FAR = wingOpts(crowWingShape, 0.90, {});
  var CROW_WING_NEAR = wingOpts(crowWingShape, 1.00, { rim: true });
  var CROW_WING_NEAR_PATCH = wingOpts(crowWingShape, 1.00, { rim: true, patch: true });
  var OWL_WING_FAR = wingOpts(owlWingShape, 0.98, { baseAngle: 0.78, amp: 0.62, squash: 0.18 });
  var OWL_WING_NEAR = wingOpts(owlWingShape, 1.12, { baseAngle: 0.78, amp: 0.62, squash: 0.18, rim: true });
  var SPARROW_WING_FAR = wingOpts(crowWingShape, 0.82, { baseAngle: 0.55, amp: 1.25, squash: 0.30 });
  var SPARROW_WING_NEAR = wingOpts(crowWingShape, 0.88, { baseAngle: 0.55, amp: 1.25, squash: 0.30 });

  function strokeRim(g, pal, size, alpha, path) {
    if (!pal.dark) return;
    g.save();
    g.globalAlpha = alpha * pal.rimAlpha;
    g.strokeStyle = pal.rim;
    g.lineWidth = 1.05 / Math.max(8, size);
    if (path) g.stroke(path); else g.stroke();
    g.restore();
  }

  function drawWing(g, phase, alpha, size, pal, opts) {
    var lift = Math.sin(phase);
    var flex = Math.sin(phase - 0.85);
    var ang = opts.baseAngle + lift * opts.amp;
    var foreshorten = 0.96 - opts.squash * Math.abs(Math.cos(phase));
    var buckets = opts.buckets;
    var path = null;
    if (buckets) {
      var idx = Math.round((flex + 1) * 0.5 * (FLEX_STEPS - 1));
      if (idx < 0) idx = 0; else if (idx > FLEX_STEPS - 1) idx = FLEX_STEPS - 1;
      path = buckets[idx];
    }
    g.save();
    g.translate(0.04, -0.07);
    g.rotate(ang);
    g.scale(1, foreshorten);
    var prev = g.globalAlpha;
    g.globalAlpha = prev * alpha;
    g.fillStyle = pal.ink;
    if (path) g.fill(path);
    else { g.beginPath(); opts.shape(g, opts.L, flex); g.fill(); }
    if (opts.rim) strokeRim(g, pal, size, alpha, path);
    if (opts.patch) {
      g.save();
      g.globalAlpha = prev * alpha * 0.9;
      g.fillStyle = pal.bone;
      g.beginPath();
      g.ellipse(-0.16, -opts.L * 0.46, 0.085, 0.19, 0.36, 0, TAU);
      g.fill();
      g.restore();
    }
    g.globalAlpha = prev;
    g.restore();
  }

  /* ── static silhouettes ───────────────────────────────────────────
     Shapes that do not depend on the flap phase: baked once, filled as-is.
     A single path holds every sub-shape that shares a fill, which also
     saves a fill() call per part. */
  function crowNeckShape(g) {
    g.moveTo(-0.10, -0.09);
    g.quadraticCurveTo(-0.22, 0.0, -0.10, 0.09);
    g.closePath();
  }
  function crowHeadShape(g) { g.arc(0.02, 0, 0.115, 0, TAU); }
  function crowBeakUpperShape(g) {
    g.moveTo(0.08, -0.055);
    g.lineTo(0.40, -0.01);
    g.lineTo(0.09, 0.005);
    g.closePath();
  }
  var CROW_NECK = bake(crowNeckShape);
  var CROW_HEAD = bake(crowHeadShape);
  var CROW_BEAK_UPPER = bake(crowBeakUpperShape);

  function owlTailShape(g) {
    g.moveTo(0.02, -0.10);
    g.lineTo(-0.30, -0.16);
    g.lineTo(-0.28, 0.05);
    g.lineTo(-0.32, 0.18);
    g.lineTo(-0.02, 0.12);
    g.closePath();
  }
  function owlBodyShape(g) {
    g.moveTo(0.34, -0.04);
    g.bezierCurveTo(0.30, -0.20, 0.06, -0.26, -0.16, -0.20);
    g.bezierCurveTo(-0.42, -0.12, -0.48, 0.10, -0.32, 0.20);
    g.bezierCurveTo(-0.12, 0.30, 0.24, 0.22, 0.36, 0.08);
    g.closePath();
  }
  function owlEarsShape(g) {
    g.moveTo(-0.06, -0.13); g.lineTo(-0.14, -0.30); g.lineTo(0.02, -0.20); g.closePath();
    g.moveTo(0.14, -0.13); g.lineTo(0.22, -0.29); g.lineTo(0.08, -0.20); g.closePath();
  }
  function owlHeadShape(g) { g.ellipse(0.02, 0.0, 0.20, 0.17, 0.08, 0, TAU); }
  function owlEyesShape(g) {
    g.moveTo(0.048, -0.02);
    g.ellipse(0.0, -0.02, 0.048, 0.042, 0, 0, TAU);
    g.moveTo(0.178, -0.02);
    g.ellipse(0.13, -0.02, 0.048, 0.042, 0, 0, TAU);
  }
  function owlPupilsShape(g) {
    /* moveTo the exact arc start point (cx + r) so each eye is its own
       subpath and no chord is added between them */
    g.moveTo(0.030, -0.02);
    g.arc(0.012, -0.02, 0.018, 0, TAU);
    g.moveTo(0.160, -0.02);
    g.arc(0.142, -0.02, 0.018, 0, TAU);
  }
  function owlBillShape(g) {
    g.moveTo(0.06, 0.07); g.lineTo(0.02, 0.15); g.lineTo(0.08, 0.12); g.lineTo(0.13, 0.15); g.closePath();
  }
  var OWL_TAIL = bake(owlTailShape);
  var OWL_BODY = bake(owlBodyShape);
  var OWL_EARS = bake(owlEarsShape);
  var OWL_HEAD = bake(owlHeadShape);
  var OWL_EYES = bake(owlEyesShape);
  var OWL_PUPILS = bake(owlPupilsShape);
  var OWL_BILL = bake(owlBillShape);

  function sparrowTailShape(g) {
    g.moveTo(-0.30, -0.05);
    g.lineTo(-0.66, -0.12);
    g.lineTo(-0.62, 0.08);
    g.lineTo(-0.30, 0.10);
    g.closePath();
  }
  function sparrowBodyShape(g) {
    g.moveTo(0.36, -0.03);
    g.bezierCurveTo(0.26, -0.18, -0.10, -0.18, -0.36, -0.04);
    g.bezierCurveTo(-0.44, 0.0, -0.42, 0.12, -0.30, 0.15);
    g.bezierCurveTo(-0.04, 0.20, 0.24, 0.14, 0.36, 0.05);
    g.closePath();
  }
  function sparrowHeadShape(g) { g.arc(0, 0, 0.14, 0, TAU); }
  function sparrowBeakShape(g) {
    g.moveTo(0.10, -0.05);
    g.lineTo(0.32, -0.01);
    g.lineTo(0.11, 0.04);
    g.closePath();
  }
  var SPARROW_TAIL = bake(sparrowTailShape);
  var SPARROW_BODY = bake(sparrowBodyShape);
  var SPARROW_HEAD = bake(sparrowHeadShape);
  var SPARROW_BEAK = bake(sparrowBeakShape);

  function featherShape(g) {
    g.moveTo(0, -1);
    g.bezierCurveTo(0.5, -0.4, 0.42, 0.5, 0, 1);
    g.bezierCurveTo(-0.16, 0.4, -0.22, -0.35, 0, -1);
    g.closePath();
  }
  var FEATHER = bake(featherShape);

  function drawCrowLocal(g, b, t, pal, size) {
    var phase = b.flapPhase;
    var bodyBob = Math.sin(phase + 0.5) * 0.055;
    var bodyPitch = Math.sin(phase - 0.2) * 0.10;
    var stretch = 1 + Math.sin(phase + 0.9) * 0.05;
    var chest = Math.sin(phase - 0.4) * 0.035;
    var tailK = b.longTail ? 1.45 : 1;

    /* far wing — behind everything, offset phase */
    drawWing(g, phase + 2.2, 0.55, size, pal, WING_FAR);

    g.save();
    g.translate(0, bodyBob);
    g.rotate(bodyPitch);

    /* tail fans and wags with the stroke */
    var tailWag = Math.sin(phase + 1.1) * 0.26;
    var tailSpread = 0.86 + 0.22 * Math.sin(phase + 0.6);
    g.save();
    g.translate(-0.38, 0.02);
    g.rotate(tailWag);
    g.beginPath();
    g.moveTo(-0.02, -0.10);
    g.lineTo(-0.40 * tailK, -0.20 * tailSpread - 0.02);
    g.lineTo(-0.56 * tailK, -0.04 * tailSpread);
    g.lineTo(-0.53 * tailK, 0.10 * tailSpread);
    g.lineTo(-0.40 * tailK, 0.19 * tailSpread);
    g.lineTo(-0.02, 0.10);
    g.closePath();
    g.fillStyle = pal.ink;
    g.fill();
    g.restore();

    /* body (the chest breathes with the stroke, so this one is built live) */
    g.save();
    g.scale(stretch, 1);
    g.beginPath();
    g.moveTo(0.38, -0.05);
    g.bezierCurveTo(0.30, -0.17 - chest, -0.10, -0.19 - chest * 0.6, -0.46, -0.09);
    g.bezierCurveTo(-0.56, -0.05, -0.56, 0.07, -0.44, 0.11);
    g.bezierCurveTo(-0.10, 0.21 + chest, 0.28, 0.14 + chest * 0.5, 0.40, 0.03);
    g.closePath();
    g.fillStyle = pal.ink;
    g.fill();
    g.restore();

    /* head + neck + beak */
    var headBobY = Math.sin(phase - 0.9) * 0.045;
    var headBobX = Math.cos(phase - 0.9) * 0.025;
    var headPitch = Math.sin(phase + 0.2) * 0.14;
    g.save();
    g.translate(0.42 + headBobX, -0.03 + headBobY);
    g.rotate(headPitch);
    g.fillStyle = pal.ink;
    fillBaked(g, CROW_NECK, crowNeckShape);
    fillBaked(g, CROW_HEAD, crowHeadShape);
    var beakGap = 0.02 + 0.025 * (0.5 + 0.5 * Math.sin(phase + 0.7));
    fillBaked(g, CROW_BEAK_UPPER, crowBeakUpperShape);
    g.beginPath();
    g.moveTo(0.08, 0.015);
    g.lineTo(0.38, 0.015 + beakGap);
    g.lineTo(0.09, 0.055);
    g.closePath(); g.fill();
    g.restore();

    g.restore();

    /* near wing */
    drawWing(g, phase, 0.96, size, pal, b.longTail ? CROW_WING_NEAR_PATCH : CROW_WING_NEAR);
  }

  function drawOwlLocal(g, b, t, pal, size) {
    var phase = b.flapPhase;
    var bodyBob = Math.sin(phase + 0.9) * 0.035;

    /* far wing — broad, slow, silent */
    drawWing(g, phase + 1.9, 0.52, size, pal, OWL_WING_FAR);

    g.save();
    g.translate(0, bodyBob);
    g.rotate(Math.sin(phase - 0.4) * 0.05);

    /* short fan tail */
    g.save();
    g.translate(-0.34, 0.05);
    g.rotate(Math.sin(phase + 1.0) * 0.12);
    g.fillStyle = pal.ink;
    fillBaked(g, OWL_TAIL, owlTailShape);
    g.restore();

    /* round body */
    g.fillStyle = pal.ink;
    fillBaked(g, OWL_BODY, owlBodyShape);

    /* round head, ear tufts, glassy eyes that blink */
    g.save();
    g.translate(0.38, -0.08);
    g.rotate(Math.sin(phase + 0.3) * 0.05);
    g.fillStyle = pal.ink;
    fillBaked(g, OWL_EARS, owlEarsShape);
    fillBaked(g, OWL_HEAD, owlHeadShape);
    if (!b.blinking) {
      g.fillStyle = pal.bone;
      fillBaked(g, OWL_EYES, owlEyesShape);
      g.fillStyle = pal.ink;
      fillBaked(g, OWL_PUPILS, owlPupilsShape);
    } else {
      g.strokeStyle = pal.bone;
      g.lineWidth = 1.1 / Math.max(8, size);
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(-0.04, -0.02); g.lineTo(0.04, -0.02); g.stroke();
      g.beginPath(); g.moveTo(0.09, -0.02); g.lineTo(0.17, -0.02); g.stroke();
    }
    g.fillStyle = pal.ink;
    fillBaked(g, OWL_BILL, owlBillShape);
    g.restore();

    g.restore();

    /* near wing */
    drawWing(g, phase, 0.96, size, pal, OWL_WING_NEAR);
  }

  function drawSparrowLocal(g, b, pal, size) {
    var phase = b.flapPhase;
    var bob = Math.sin(phase + 0.4) * 0.05;

    drawWing(g, phase + 2.0, 0.55, size, pal, SPARROW_WING_FAR);

    g.save();
    g.translate(0, bob);

    g.fillStyle = pal.ink;
    fillBaked(g, SPARROW_TAIL, sparrowTailShape);
    fillBaked(g, SPARROW_BODY, sparrowBodyShape);

    g.save();
    g.translate(0.36, -0.05);
    g.rotate(Math.sin(phase + 0.6) * 0.12);
    fillBaked(g, SPARROW_HEAD, sparrowHeadShape);
    fillBaked(g, SPARROW_BEAK, sparrowBeakShape);
    g.restore();

    g.restore();

    drawWing(g, phase, 0.96, size, pal, SPARROW_WING_NEAR);
  }

  function drawFeather(g, f, x, y, t) {
    g.save();
    g.translate(x, y);
    g.rotate(f.rot + Math.sin(t * f.swaySpeed + f.phase) * 0.55);
    g.scale(f.size, f.size);
    g.globalAlpha = f.alpha;
    g.fillStyle = state.palette.ink;
    fillBaked(g, FEATHER, featherShape);
    g.restore();
  }

  /* ── flock ────────────────────────────────────────────────────── */
  function marginFor(b) { return 90 + (b.size || 30) * 1.4; }

  function makeCrow(depth, x, y, dir, sizeBase) {
    var low = lowPower();
    var size = sizeBase || rand(20, 32);
    size *= (0.58 + depth * 0.9);
    return {
      kind: 'crow', depth: depth,
      x: x, y: y, dir: dir,
      vx: dir * rand(46, 82) * (0.55 + depth * 0.85),
      vy: rand(-6, 6),
      size: size,
      alpha: rand(.28, .38) + depth * .28,
      flapSpeed: rand(4.8, 6.8) * (0.78 + depth * 0.32) * (low ? 0.9 : 1),
      flapPhase: rand(0, TAU),
      wanderPhase: rand(0, TAU),
      wanderSpeed: rand(.25, .62),
      bobAmp: rand(3, 9),
      scatterX: 0, scatterY: 0, alert: 0,
      longTail: false, wideWings: false,
      blinkUntil: 0, nextBlink: 0
    };
  }

  function makeMagpie(depth, x, y, dir) {
    var b = makeCrow(depth, x, y, dir, rand(22, 30));
    b.kind = 'magpie';
    b.longTail = true;
    b.alpha = rand(.32, .42) + depth * .26;
    b.flapSpeed *= 1.08;
    b.vx *= 0.95;
    return b;
  }

  function makeOwl(depth, x, y, dir) {
    var size = rand(34, 48) * (0.62 + depth * 0.82);
    return {
      kind: 'owl', depth: depth,
      x: x, y: y, dir: dir,
      vx: dir * rand(17, 31) * (0.6 + depth * 0.5),
      vy: rand(-2, 2),
      size: size,
      alpha: rand(.3, .4) + depth * .26,
      flapSpeed: rand(1.25, 1.85),
      flapPhase: rand(0, TAU),
      wanderPhase: rand(0, TAU),
      wanderSpeed: rand(.18, .34),
      bobAmp: rand(2, 5),
      scatterX: 0, scatterY: 0, alert: 0,
      longTail: false, wideWings: true,
      blinkUntil: 0, nextBlink: rand(1.6, 5.5)
    };
  }

  function makeSparrow(depth, x, y, dir, vy) {
    var size = rand(7, 12) * (0.72 + depth * 0.5);
    var speed = rand(210, 360) * (0.75 + depth * 0.4);
    return {
      kind: 'sparrow', depth: depth,
      x: x, y: y, dir: dir,
      vx: dir * speed,
      vy: vy,
      targetVy: vy,
      dartAt: 0,
      size: size,
      alpha: rand(.45, .58) + depth * .22,
      flapSpeed: rand(15, 22),
      flapPhase: rand(0, TAU),
      wanderPhase: rand(0, TAU),
      wanderSpeed: rand(1.2, 2.6),
      bobAmp: rand(2, 5),
      scatterX: 0, scatterY: 0, alert: .35,
      life: rand(4, 7),
      longTail: false, wideWings: false,
      blinkUntil: 0, nextBlink: 0
    };
  }

  function makeBurstBird(x, y, sparrow) {
    var ang = rand(0, TAU);
    var depth = rand(.25, 1);
    var speed = rand(120, 360) * (0.7 + depth * 0.5);
    var b = sparrow
      ? makeSparrow(depth, x, y, Math.cos(ang) >= 0 ? 1 : -1, Math.sin(ang) * speed)
      : makeCrow(depth, x, y, Math.cos(ang) >= 0 ? 1 : -1, rand(24, 40));
    b.kind = sparrow ? 'burst-sparrow' : 'burst-crow';
    b.vx = Math.cos(ang) * speed;
    b.vy = Math.sin(ang) * speed;
    b.dir = b.vx >= 0 ? 1 : -1;
    b.x = x + b.vx * 0.06;
    b.y = y + b.vy * 0.06;
    b.size *= 0.9;
    b.life = rand(3.4, 6.2);
    b.maxLife = b.life;
    b.alpha = rand(.5, .82);
    b.flapSpeed *= 1.25;
    b.alert = 1;
    return b;
  }

  function makeFeather(x, y) {
    return {
      x: x == null ? rand(0, state.w) : x,
      y: y == null ? rand(-40, state.h * 0.7) : y,
      vx: rand(-16, 4),
      vy: rand(8, 22),
      rot: rand(0, TAU),
      vr: rand(-1.2, 1.2),
      size: rand(5, 10),
      alpha: rand(.12, .26),
      depth: rand(.2, .8),
      phase: rand(0, TAU),
      swaySpeed: rand(.6, 1.4),
      swayAmp: rand(10, 26),
      life: 0
    };
  }

  function initFlock() {
    state.birds.length = 0;
    state.feathers.length = 0;
    var low = lowPower();
    var legacy = state.legacyCrow;
    var density = low ? 0.45 : (legacy ? 0.62 : 1);
    var w = state.w, h = state.h;
    if (w < 720) density *= 0.62;
    var groups = Math.max(1, Math.round((legacy ? 2 : 3) * density));
    var owls = low ? 1 : (legacy ? 1 : 2);

    var i, j, dir, gx, gy, count, depth;
    for (i = 0; i < groups; i++) {
      dir = Math.random() < 0.5 ? 1 : -1;
      depth = rand(.3, 1);
      gy = rand(h * 0.10, h * 0.62);
      gx = rand(-w * 0.15, w * 0.95);
      count = legacy ? 3 : (Math.random() < 0.5 ? 3 : 4);
      for (j = 0; j < count; j++) {
        var b = makeCrow(depth * rand(.82, 1), gx + (j - (count - 1) / 2) * rand(34, 62), gy + rand(-26, 26), dir);
        b.depth = clamp(b.depth, .1, 1);
        state.birds.push(b);
      }
    }

    for (i = 0; i < owls; i++) {
      dir = Math.random() < 0.5 ? 1 : -1;
      var od = rand(.45, 1);
      state.birds.push(makeOwl(od, rand(-w * 0.1, w), rand(h * 0.10, h * 0.55), dir));
    }

    if (!low && !legacy) {
      state.birds.push(makeMagpie(rand(.4, .8), rand(0, w), rand(h * 0.12, h * 0.5), Math.random() < 0.5 ? 1 : -1));
    }

    var fCount = low ? 2 : (legacy ? 3 : 6);
    for (i = 0; i < fCount; i++) state.feathers.push(makeFeather());

    state.sortDirty = true;
    state.sparrowAt = performance.now() / 1000 + rand(3.5, 8.5);
  }

  function spawnSparrows(now) {
    var count = 0;
    for (var i = 0; i < state.birds.length; i++) {
      var k = state.birds[i].kind;
      if (k === 'sparrow') count++;
    }
    if (count >= 6) return;
    var n = (Math.random() < 0.55 ? 2 : 3);
    if (lowPower()) n = Math.min(n, 2);
    var dir = Math.random() < 0.5 ? 1 : -1;
    var y0 = rand(state.h * 0.10, state.h * 0.62);
    var vy0 = rand(-45, 45);
    for (var j = 0; j < n; j++) {
      var depth = rand(.25, .85);
      var x = (dir > 0 ? -70 : state.w + 70) - dir * (j * 34 + rand(0, 20));
      state.birds.push(makeSparrow(depth, x, y0 + rand(-34, 34), dir, vy0 + rand(-22, 22)));
    }
    state.sortDirty = true;
  }

  /* ── pointer scatter / burst ──────────────────────────────────── */
  function scatterNear(x, y, strength) {
    for (var i = 0; i < state.birds.length; i++) {
      var b = state.birds[i];
      var dx = b.x - x;
      var dy = b.y - y;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      var reach = 150 + b.size * 1.8;
      if (d < reach) {
        var f = (1 - d / reach) * strength;
        b.scatterX += (dx / d) * f * 210;
        b.scatterY += (dy / d) * f * 190;
        b.alert = 1;
      }
    }
    for (var j = 0; j < state.feathers.length; j++) {
      var fe = state.feathers[j];
      var fx = fe.x - x, fy = fe.y - y;
      var fd = Math.sqrt(fx * fx + fy * fy) || 1;
      if (fd < 180) {
        fe.vx += (fx / fd) * 60 * strength;
        fe.vy += (fy / fd) * 40 * strength;
      }
    }
  }

  function burst(x, y, source) {
    if (reduced()) return;
    var now = performance.now();
    if (now - state.burstAt < 1100) return;
    state.burstAt = now;
    if (x == null) x = state.pointer.active ? state.pointer.x : state.w * 0.5;
    if (y == null) y = state.pointer.active ? state.pointer.y : state.h * 0.32;
    x = clamp(x, 0, state.w);
    y = clamp(y, 0, state.h);
    var n = lowPower() ? 8 : 18;
    for (var i = 0; i < n; i++) {
      state.birds.push(makeBurstBird(x, y, i % 4 === 3));
    }
    state.sortDirty = true;
    for (var f = 0; f < (lowPower() ? 3 : 7); f++) {
      var fe = makeFeather(x + rand(-24, 24), y + rand(-20, 20));
      fe.vx = rand(-60, 60);
      fe.vy = rand(-70, 20);
      fe.alpha = rand(.18, .4);
      state.feathers.push(fe);
    }
    scatterNear(x, y, 1.3);
    if (soundOn) cawChorus();
    try {
      doc.dispatchEvent(new CustomEvent('atlas-birds-burst', { detail: { x: x, y: y, source: source || 'burst' } }));
    } catch (e) {}
  }

  /* ── update ───────────────────────────────────────────────────── */
  function update(dt, now) {
    var p = state.pointer;
    var w = state.w, h = state.h;
    var tx = p.active ? p.x : w / 2;
    var ty = p.active ? p.y : h / 2;
    state.pointerSmooth.x += (tx - state.pointerSmooth.x) * Math.min(1, dt * 5.5);
    state.pointerSmooth.y += (ty - state.pointerSmooth.y) * Math.min(1, dt * 5.5);
    state.scroll.ref += (state.scroll.y - state.scroll.ref) * Math.min(1, dt * 5);
    var scrollPar = clamp(-(state.scroll.y - state.scroll.ref) * 0.07, -18, 18);
    var parX = ((state.pointerSmooth.x - w / 2) / Math.max(1, w)) * 15;
    var parY = ((state.pointerSmooth.y - h / 2) / Math.max(1, h)) * 9;

    var second = now / 1000;
    if (second > state.sparrowAt && !reduced()) {
      spawnSparrows(now);
      state.sparrowAt = second + (lowPower() ? rand(14, 24) : rand(7, 14));
    }

    for (var i = state.birds.length - 1; i >= 0; i--) {
      var b = state.birds[i];
      var ox = parX * b.depth;
      var oy = parY * b.depth + scrollPar * b.depth;
      var sx = b.x + ox;
      var sy = b.y + oy;

      /* cursor repulsion */
      if (p.active) {
        var dx = sx - p.x;
        var dy = sy - p.y;
        var d2 = dx * dx + dy * dy;
        var reach = (b.kind === 'sparrow' ? 110 : (b.kind === 'owl' ? 150 : 165)) + b.depth * 90;
        if (d2 < reach * reach && d2 > 4) {
          var d = Math.sqrt(d2);
          var f = (1 - d / reach);
          var force = b.kind === 'owl' ? 95 : (b.kind === 'sparrow' ? 320 : 185);
          b.scatterX += (dx / d) * f * force * dt * 9;
          b.scatterY += (dy / d) * f * force * dt * 9;
          b.alert = Math.max(b.alert || 0, f * 0.85);
        }
      }

      b.flapPhase += b.flapSpeed * (1 + (b.alert || 0) * 0.8) * dt;
      b.alert *= Math.exp(-2.1 * dt);

      if (b.kind === 'burst-crow' || b.kind === 'burst-sparrow') {
        b.x += (b.vx + b.scatterX) * dt;
        b.y += (b.vy + b.scatterY) * dt;
        b.vy += 16 * dt;
        b.vx *= Math.exp(-0.22 * dt);
        b.scatterX *= Math.exp(-2.4 * dt);
        b.scatterY *= Math.exp(-2.4 * dt);
        b.life -= dt;
        if (b.life <= 0.02 || b.x < -160 || b.x > w + 160 || b.y < -160 || b.y > h + 160) {
          state.birds.splice(i, 1);
        }
        continue;
      }

      b.wanderPhase += b.wanderSpeed * dt;

      if (b.kind === 'sparrow') {
        if (now / 1000 > b.dartAt) {
          b.targetVy = rand(-110, 110);
          b.dartAt = now / 1000 + rand(.35, .95);
        }
        b.vy += (b.targetVy - b.vy) * Math.min(1, dt * 3.2);
        b.x += (b.vx + b.scatterX) * dt;
        b.y += (b.vy + b.scatterY + Math.sin(b.wanderPhase) * 18) * dt;
        b.scatterX *= Math.exp(-2.8 * dt);
        b.scatterY *= Math.exp(-2.8 * dt);
        b.life -= dt;
        if (b.life <= 0 || b.x < -120 || b.x > w + 120 || b.y < -120 || b.y > h + 120) {
          state.birds.splice(i, 1);
        }
        continue;
      }

      var vy = b.vy + Math.sin(b.wanderPhase) * b.bobAmp;
      b.x += (b.vx + b.scatterX) * dt;
      b.y += (vy + b.scatterY) * dt;
      b.scatterX *= Math.exp(-2.3 * dt);
      b.scatterY *= Math.exp(-2.3 * dt);

      if (b.kind === 'owl') {
        if (now / 1000 > b.nextBlink) {
          b.blinking = true;
          b.blinkUntil = now + 120;
          b.nextBlink = now / 1000 + rand(2.6, 6.5);
        }
        if (b.blinking && now > b.blinkUntil) b.blinking = false;
      }

      /* wrap / respawn on screen edges */
      var m = marginFor(b);
      sx = b.x + ox;
      sy = b.y + oy;
      if (b.dir > 0 && sx > w + m) {
        b.x = -m - ox;
        b.y = rand(h * 0.08, h * 0.72);
        b.scatterX = 0; b.scatterY = 0;
      } else if (b.dir < 0 && sx < -m) {
        b.x = w + m - ox;
        b.y = rand(h * 0.08, h * 0.72);
        b.scatterX = 0; b.scatterY = 0;
      }
      if (sy > h + m) { b.y = -m - oy; }
      else if (sy < -m) { b.y = h + m - oy; }
    }

    /* feathers */
    for (var j = 0; j < state.feathers.length; j++) {
      var fe = state.feathers[j];
      fe.phase += fe.swaySpeed * dt;
      fe.x += (fe.vx + Math.sin(fe.phase) * fe.swayAmp) * dt;
      fe.y += fe.vy * dt;
      fe.rot += fe.vr * dt;
      fe.vx *= Math.exp(-0.25 * dt);
      fe.vy += 4 * dt;
      if (fe.y > h + 40 || fe.x < -60 || fe.x > w + 60) {
        var fresh = makeFeather();
        fresh.y = -30;
        state.feathers[j] = fresh;
      }
    }

    /* Perch rects are cached from scroll / resize / pointer handlers (see
       scheduleRectSync) so no getBoundingClientRect runs inside this loop:
       reading layout here would force a style recalc on every frame. */
    updateHeads();
  }

  /* ── render ───────────────────────────────────────────────────── */
  function render(now) {
    var g = state.ctx;
    if (!g) return;
    var pal = state.palette;
    var w = state.w, h = state.h;
    g.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.lineJoin = 'round';
    g.lineCap = 'round';

    var p = state.pointer;
    var tx = p.active ? p.x : w / 2;
    var ty = p.active ? p.y : h / 2;
    var parX = ((state.pointerSmooth.x - w / 2) / Math.max(1, w)) * 15;
    var parY = ((state.pointerSmooth.y - h / 2) / Math.max(1, h)) * 9;
    var scrollPar = clamp(-(state.scroll.y - state.scroll.ref) * 0.07, -18, 18);

    /* painter's order: far first */
    var list = state.birds;
    if (state.sortDirty && list.length > 1) {
      list.sort(function (a, b) { return a.depth - b.depth; });
      state.sortDirty = false;
    }

    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      var ox = parX * b.depth;
      var oy = parY * b.depth + scrollPar * b.depth;
      var sx = b.x + ox;
      var sy = b.y + oy;
      var m = marginFor(b);
      if (sx < -m || sx > w + m || sy < -m || sy > h + m) continue;

      var fade = 1;
      if (b.life != null && b.maxLife) fade = clamp(b.life / 0.7, 0, 1);

      g.save();
      g.translate(sx, sy);
      var pitch = clamp((b.vy + (b.scatterY || 0) * 0.6) * 0.0016, -0.34, 0.34);
      g.rotate(pitch * b.dir);
      g.scale(b.dir * b.size, b.size);
      g.globalAlpha = b.alpha * fade;

      if (b.kind === 'owl') drawOwlLocal(g, b, now, pal, b.size);
      else if (b.kind === 'sparrow' || b.kind === 'burst-sparrow') drawSparrowLocal(g, b, pal, b.size);
      else drawCrowLocal(g, b, now, pal, b.size);

      g.restore();
    }

    for (var j = 0; j < state.feathers.length; j++) {
      var f = state.feathers[j];
      var fx = f.x + parX * f.depth;
      var fy = f.y + parY * f.depth + scrollPar * f.depth;
      drawFeather(g, f, fx, fy, now / 1000);
    }
  }

  /* ── loop ─────────────────────────────────────────────────────── */
  function frame(now) {
    state.raf = 0;
    if (!state.running) return;
    /* belt and braces: a hidden tab or an off-screen canvas ends the loop
       even if its event was missed, so no rAF chain can outlive the work */
    if (document.hidden || !state.canvasVisible) { state.running = false; return; }
    var fps = lowPower() ? 15 : (state.w < 760 ? 20 : 24);
    var interval = 1000 / fps;
    /* skipped frames cost one comparison: update() and render() never run */
    if (now - state.lastFrame < interval - 1) {
      state.raf = requestAnimationFrame(frame);
      return;
    }
    var dt = Math.min((now - (state.lastFrame || now)) / 1000, 0.08);
    state.lastFrame = now;
    update(dt, now);
    render(now);
    state.raf = requestAnimationFrame(frame);
  }

  function startLoop() {
    if (state.running || reduced() || !state.ctx) return;
    if (document.hidden || !state.canvasVisible) return;
    state.running = true;
    state.lastFrame = 0;
    state.raf = requestAnimationFrame(frame);
  }

  function stopLoop() {
    state.running = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
  }

  function applyMotionMode() {
    if (reduced()) {
      stopLoop();
      if (state.ctx) {
        state.ctx.setTransform(1, 0, 0, 1, 0, 0);
        state.ctx.clearRect(0, 0, state.canvas.width, state.canvas.height);
      }
      resetHeads();
    } else {
      startLoop();
    }
  }

  /* ── canvas setup ─────────────────────────────────────────────── */
  /* Fill rate dominates the frame, so the backing store is capped at one
     device pixel per CSS pixel (0.75 in low power) instead of following a
     2x/3x display: a phone would otherwise raster 4–9x the pixels for a
     soft ink silhouette nobody inspects closely. */
  var MAX_DPR = 1;
  var MAX_DPR_LOW = 0.75;

  function resize() {
    var w = Math.max(1, window.innerWidth || doc.documentElement.clientWidth || 1);
    var h = Math.max(1, window.innerHeight || doc.documentElement.clientHeight || 1);
    refreshLowPower();
    var dpr = Math.min(window.devicePixelRatio || 1, lowPower() ? MAX_DPR_LOW : MAX_DPR);
    state.w = w;
    state.h = h;
    state.dpr = dpr;
    if (state.canvas) {
      /* CSS owns the element size (#birdCanvas is fixed inset:0, 100%) */
      var cw = Math.round(w * dpr);
      var ch = Math.round(h * dpr);
      /* Only reallocate when the size really changed: assigning width or
         height throws the backing store away, forcing a full clear plus a
         fresh allocation on every resize tick (mobile URL-bar jitter). */
      if (state.canvas.width !== cw || state.canvas.height !== ch) {
        state.canvas.width = cw;
        state.canvas.height = ch;
      }
    }
    scheduleRectSync();
    state.scroll.dirty = true;
  }

  /* The canvas is fixed and full-viewport, so it is usually always in view;
     this observer covers the cases where it is not (display:none under
     reduced motion, a page that hides the layer, or a tab the browser
     reports as hidden) and is the only place that restarts the loop after
     such a pause, which keeps exactly one rAF chain alive. */
  function watchCanvasVisibility(canvas) {
    if (!('IntersectionObserver' in window)) return;
    try {
      canvasObserver = new IntersectionObserver(function (entries) {
        var visible = false;
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) { visible = true; break; }
        }
        if (visible === state.canvasVisible) return;
        state.canvasVisible = visible;
        if (visible) startLoop(); else stopLoop();
      });
      canvasObserver.observe(canvas);
    } catch (e) { canvasObserver = null; }
  }

  /* ── ornament SVG markup ──────────────────────────────────────── */
  function puffsMarkup(list) {
    var out = '';
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      out += '<path class="bird-puff" style="--puff-x:' + p[0] + ';--puff-y:' + p[1] + ';--puff-r:' + p[2] + ';--puff-delay:' + (i * 0.05).toFixed(2) + 's" d="' +
        'M0 0c-4-6-10-6-13-3 5 2 8 5 9 9z" fill="currentColor" transform="translate(' + p[3] + ' ' + p[4] + ')"/>';
    }
    return out;
  }

  function owlSvgMarkup() {
    return '<svg class="bird-orn bird-orn--owl" viewBox="0 0 120 148" aria-hidden="true" focusable="false">' +
      '<g class="bird-puff-group">' +
        puffsMarkup([[-16, -14, -28, 44, 60], [15, -16, 24, 76, 58], [-20, -6, -34, 42, 84], [18, -5, 30, 78, 82], [0, -22, 6, 60, 34]]) +
      '</g>' +
      /* tail */
      '<path d="M52 108 L45 136 L59 131 L63 108 Z" fill="currentColor"/>' +
      /* perch branch */
      '<path d="M14 119 H106" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M27 119c-8 3-12 6-15 9M91 119c8 3 13 6 16 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M23 120l-5-4M97 120l6-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
      /* body */
      '<path d="M60 42C44 42 34 58 34 78c0 20 11 34 26 34s26-14 26-34c0-20-10-36-26-36z" fill="currentColor"/>' +
      /* folded wing cuts */
      '<path d="M43 68c-3 16 1 32 9 40M77 68c3 16-1 32-9 40" fill="none" stroke="var(--bird-cut)" stroke-width="1.3" stroke-linecap="round" opacity=".32"/>' +
      '<path d="M50 92q5 5 10 0M60 101q5 5 10 0" fill="none" stroke="var(--bird-cut)" stroke-width="1.3" stroke-linecap="round" opacity=".28"/>' +
      /* feet */
      '<path d="M55 112v7M60 112v7.5M65 112v7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M52 120h6M62 120h6M57 117l-4 3M66 117l4 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
      /* head */
      '<g class="bird-head">' +
        '<path d="M43 57L35 31l18 12zM77 57l8-26-18 12z" fill="currentColor"/>' +
        '<path d="M60 26C43 26 32 40 32 58c0 16 12 26 28 26s28-10 28-26c0-18-11-32-28-32z" fill="currentColor"/>' +
        '<path d="M37 46l22 6M83 46l-22 6" fill="none" stroke="var(--bird-cut)" stroke-width="1.5" stroke-linecap="round" opacity=".38"/>' +
        '<g class="bird-eye"><circle cx="48" cy="57" r="7.8" fill="var(--bird-cut)"/><circle cx="48" cy="57" r="3" fill="currentColor"/></g>' +
        '<g class="bird-eye"><circle cx="72" cy="57" r="7.8" fill="var(--bird-cut)"/><circle cx="72" cy="57" r="3" fill="currentColor"/></g>' +
        '<circle class="bird-eye-glow" cx="48" cy="57" r="7.8" fill="var(--bird-cut)"/>' +
        '<circle class="bird-eye-glow" cx="72" cy="57" r="7.8" fill="var(--bird-cut)"/>' +
        '<path d="M60 62l-5 9 5-4 5 4z" fill="currentColor"/>' +
      '</g>' +
    '</svg>';
  }

  function crowLocalMarkup(opts) {
    opts = opts || {};
    var puffs = opts.puffs
      ? '<g class="bird-puff-group">' +
          puffsMarkup([[-13, -11, -24, 58, 56], [14, -9, 26, 76, 60], [-10, 8, -30, 54, 74], [16, 6, 28, 78, 72]]) +
        '</g>'
      : '';
    return puffs +
      /* tail */
      '<path d="M46 64L14 96l18-2 22-24z" fill="currentColor"/>' +
      /* body */
      '<path d="M46 68c-3-14 4-27 16-33 6-3 14-4 24 0 4 2 6 6 4 10-8 1-12 5-16 13-4 8-8 16-14 20-6 4-12-2-14-10z" fill="currentColor"/>' +
      /* folded wing */
      '<path d="M62 41c12 2 18 12 14 25-6-6-12-10-18-12z" fill="currentColor"/>' +
      '<path d="M64 43c10 4 14 12 13 22" fill="none" stroke="var(--bird-cut)" stroke-width="1.2" stroke-linecap="round" opacity=".3"/>' +
      /* legs + claws */
      '<path d="M59 76v12M66 76v12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M55 90h7M63 90h7M58 87l-4 3M67 87l4 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
      /* head */
      '<g class="bird-head"' + (opts.headStyle ? ' style="' + opts.headStyle + '"' : '') + '>' +
        '<path d="M82 32c4-9 14-12 21-8 6 3 8 7 8 11l11 4-12 3c-3 6-11 9-18 6-7-3-11-9-10-16z" fill="currentColor"/>' +
        '<g class="bird-eye"><circle cx="102" cy="33" r="3.6" fill="var(--bird-cut)"/><circle cx="102.6" cy="33" r="1.5" fill="currentColor"/></g>' +
        '<circle class="bird-eye-glow" cx="102" cy="33" r="3.8" fill="var(--bird-cut)"/>' +
        '<path d="M90 27c7-3 15-1 20 8" fill="none" stroke="var(--bird-cut)" stroke-width="1.1" stroke-linecap="round" opacity=".32"/>' +
      '</g>';
  }

  function crowSvgMarkup() {
    return '<svg class="bird-orn bird-orn--crow" viewBox="0 0 128 100" aria-hidden="true" focusable="false">' +
      /* branch */
      '<path d="M8 88H120" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M22 89c-7 3-11 5-14 8M101 89c7 2 11 5 14 8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
      '<path d="M20 90l-5-4M106 90l5-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      crowLocalMarkup({ puffs: true }) +
    '</svg>';
  }

  function parliamentSvgMarkup() {
    var wire = 'M0 50C48 44 96 52 152 47s106 0 168 4';
    var entries = [
      { x: 44, s: 0.34, flip: 1, d: '-0.4s' },
      { x: 92, s: 0.38, flip: -1, d: '-1.8s' },
      { x: 146, s: 0.36, flip: 1, d: '-2.6s' },
      { x: 202, s: 0.40, flip: -1, d: '-1.1s' },
      { x: 256, s: 0.32, flip: 1, d: '-3.2s' }
    ];
    var out = '';
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var y = 50 + (i % 2 === 0 ? -1 : 1);
      out += '<g transform="translate(' + e.x + ' ' + y + ') scale(' + (e.flip * e.s) + ' ' + e.s + ') translate(-64 -88)">' +
        crowLocalMarkup({ puffs: false, headStyle: '--bird-bob-delay:' + e.d }) +
      '</g>';
    }
    return '<svg class="bird-orn bird-orn--parliament" viewBox="0 0 320 66" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">' +
      '<path d="' + wire + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".7"/>' +
      out +
    '</svg>';
  }

  /* ── ornament placement ───────────────────────────────────────── */
  function canHost(host) {
    if (!host || !host.appendChild) return false;
    if (host.closest && host.closest('.bird-perch, .skip-link, .svg-defs')) return false;
    return true;
  }

  function addPerch(host, type, opts) {
    if (!canHost(host)) return null;
    if (host.querySelector(':scope > .bird-perch[data-perch="' + type + '"]')) return null;
    opts = opts || {};
    if (getComputedStyle(host).position === 'static') host.classList.add('bird-rel');
    var el = doc.createElement('div');
    el.className = 'bird-perch';
    el.setAttribute('data-perch', type);
    el.setAttribute('aria-hidden', 'true');
    if (opts.side) el.dataset.side = opts.side;
    if (opts.flip) el.dataset.flip = '1';
    if (opts.top) el.style.setProperty('--bird-owl-top', opts.top);
    if (opts.inside) el.classList.add('bird-perch--inside');
    if (type === 'hero-owl' || type === 'section-owl') el.innerHTML = owlSvgMarkup();
    else if (type === 'parliament') el.innerHTML = parliamentSvgMarkup();
    else el.innerHTML = crowSvgMarkup();

    if (type !== 'parliament') {
      el.style.setProperty('--bird-blink-delay', (-Math.random() * 7).toFixed(2) + 's');
      el.style.setProperty('--bird-bob-delay', (-Math.random() * 4.5).toFixed(2) + 's');
    }
    if (opts.prepend && host.firstChild) host.insertBefore(el, host.firstChild);
    else host.appendChild(el);
    return el;
  }

  function enhance() {
    var b = doc.body;
    if (!b) return;

    /* hero owl */
    var hero = doc.querySelector('#hero, .hero, .ch-head');
    if (hero) addPerch(hero, 'hero-owl');

    /* section breaks: parliament + occasional corner owl */
    var sections = [];
    var secNodes = doc.querySelectorAll('main > section, .section');
    for (var i = 0; i < secNodes.length; i++) {
      if (sections.indexOf(secNodes[i]) === -1) sections.push(secNodes[i]);
    }
    for (var s = 0; s < sections.length; s++) {
      var sec = sections[s];
      if (sec.id === 'hero' || sec.tagName === 'HEADER') continue;
      if ((sec.classList.contains('section') || sec.querySelector('.sec-head, .wrap')) && !sec.classList.contains('epilogue')) {
        if (!sec.querySelector(':scope > .bird-perch[data-perch="parliament"]')) {
          addPerch(sec, 'parliament', { prepend: true });
        }
      }
      if (s % 2 === 0 && (sec.classList.contains('section') || sec.querySelector('.sec-head, .wrap'))) {
        addPerch(sec, 'section-owl', { top: (s % 4 === 0 ? 116 : 236) + 'px' });
      }
    }

    /* nav crow */
    var nav = doc.querySelector('.nav-pill, .site-nav, .ch-top, nav[aria-label="Primary"]');
    if (nav) addPerch(nav, 'nav-crow');

    /* footer crow */
    var footer = doc.querySelector('.site-footer, .footer, footer');
    if (footer) addPerch(footer, 'footer-crow');

    /* cards (dynamic GitHub cards included) */
    var cards = doc.querySelectorAll('.proj, .proj-card, .card, .video-card');
    for (var c = 0; c < cards.length && c < 10; c++) {
      var card = cards[c];
      if (!canHost(card)) continue;
      if (card.querySelector(':scope > .bird-perch[data-perch="card-crow"]')) continue;
      var cs = getComputedStyle(card);
      var clips = /hidden|clip/.test(cs.overflow + ' ' + cs.overflowY);
      addPerch(card, 'card-crow', { inside: clips, flip: c % 2 === 1 });
    }

    refreshPerchList();
  }

  /* Perch elements are pruned when they leave the DOM (dynamic cards and
     sections are re-rendered), so `perches` cannot grow without bound and
     AtlasBirds.perches keeps reporting the number of live perches. */
  function refreshPerchList() {
    for (var i = perches.length - 1; i >= 0; i--) {
      var gone = perches[i];
      if (gone.el.isConnected) continue;
      delete gone.el.dataset.birdReg;
      if (perchObserver) { try { perchObserver.unobserve(gone.el); } catch (e) {} }
      perches.splice(i, 1);
    }
    var nodes = doc.querySelectorAll('.bird-perch');
    for (var j = 0; j < nodes.length; j++) {
      var el = nodes[j];
      if (!el.isConnected || el.dataset.birdReg === '1') continue;
      el.dataset.birdReg = '1';
      var perch = {
        el: el,
        type: el.getAttribute('data-perch') || '',
        head: el.querySelector('.bird-head'),
        rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
        lastHead: '',
        timer: 0
      };
      perches.push(perch);
      watchPerchVisibility(el);
    }
    scheduleRectSync();
  }

  /* Offscreen perches are flagged so birds.css can pause their looping SVG
     animations; only what is on screen (plus a 120px margin) animates. */
  function watchPerchVisibility(el) {
    if (doc.hidden) el.classList.add('is-paused');
    if (!perchObserver) {
      if (!('IntersectionObserver' in window)) return;
      try {
        perchObserver = new IntersectionObserver(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            var e = entries[i];
            if (e.isIntersecting) e.target.classList.remove('is-offscreen');
            else e.target.classList.add('is-offscreen');
          }
        }, { rootMargin: '120px' });
      } catch (err) { perchObserver = null; return; }
    }
    try { perchObserver.observe(el); } catch (err) {}
  }

  /* Pause ornament animation while the tab is hidden (the canvas loop
     already stops there). */
  function setPerchesPaused(paused) {
    for (var i = 0; i < perches.length; i++) {
      var el = perches[i].el;
      if (el.isConnected) el.classList.toggle('is-paused', !!paused);
    }
  }

  function refreshPerchRects() {
    for (var i = 0; i < perches.length; i++) {
      var p = perches[i];
      if (!p.el.isConnected) continue;
      p.rect = p.el.getBoundingClientRect();
    }
  }

  function syncPerchRects() {
    if (!state.rectsDirty) return;
    state.rectsDirty = false;
    refreshPerchRects();
  }

  /* Coalesce bursts of scroll / resize events into a single measurement,
     always outside the animation frame. */
  function scheduleRectSync() {
    state.rectsDirty = true;
    if (rectSyncTimer) return;
    rectSyncTimer = setTimeout(function () {
      rectSyncTimer = 0;
      syncPerchRects();
    }, 120);
  }

  function resetHeads() {
    state.headsX = -1;
    state.headsY = -1;
    if (!state.headsMoved) return;
    for (var i = 0; i < perches.length; i++) {
      var p = perches[i];
      if (!p.el.isConnected) continue;
      if ((p.type === 'hero-owl' || p.type === 'section-owl') && p.head && !p.el.classList.contains('is-reacting')) {
        p.head.style.transform = '';
        p.lastHead = '';
      }
    }
    state.headsMoved = false;
  }

  function updateHeads() {
    if (reduced() || !state.pointer.active) { resetHeads(); return; }
    var px = state.pointer.x, py = state.pointer.y;
    /* These transforms are the only DOM writes left in the frame loop, so the
       whole pass is skipped while the pointer has not moved: a resting cursor
       then costs no style recalc at all. */
    if (px === state.headsX && py === state.headsY) return;
    state.headsX = px;
    state.headsY = py;
    for (var i = 0; i < perches.length; i++) {
      var p = perches[i];
      if (!p.el.isConnected) continue;
      if (p.el.classList.contains('is-offscreen')) continue;
      if (p.type !== 'hero-owl' && p.type !== 'section-owl') continue;
      var r = p.rect;
      if (!r || r.width < 2) continue;
      if (p.el.classList.contains('is-reacting')) continue;
      var cx = r.left + r.width * 0.5;
      var cy = r.top + r.height * 0.38;
      var dx = clamp((px - cx) / Math.max(150, r.width * 3.1), -1, 1);
      var dy = clamp((py - cy) / Math.max(150, r.height * 2.2), -1, 1);
      if (p.head) {
        var next = 'translate(' + (dx * 4.2).toFixed(2) + 'px,' + (dy * 3.4).toFixed(2) + 'px) rotate(' + (dx * 7.5).toFixed(1) + 'deg)';
        if (p.lastHead !== next) {
          p.lastHead = next;
          p.head.style.transform = next;
          state.headsMoved = true;
        }
      }
    }
  }

  function hitTestPerch(x, y) {
    /* click-time measurement: hit testing must see the layout as it is now */
    refreshPerchRects();
    state.rectsDirty = false;
    for (var i = perches.length - 1; i >= 0; i--) {
      var p = perches[i];
      if (!p.el.isConnected) continue;
      var r = p.rect;
      if (!r || !r.width || !r.height) continue;
      var pad = 5;
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad + 4) {
        return p;
      }
    }
    return null;
  }

  function reactPerch(p) {
    var el = p.el;
    el.classList.remove('is-reacting');
    void el.offsetWidth;
    el.classList.add('is-reacting');
    if (p.timer) clearTimeout(p.timer);
    p.timer = setTimeout(function () { el.classList.remove('is-reacting'); }, 920);
    if (soundOn) {
      if (p.type === 'hero-owl' || p.type === 'section-owl') hoot();
      else if (p.type === 'parliament') cawChorus();
      else caw();
    }
  }

  function reactAll() {
    for (var i = 0; i < perches.length; i++) reactPerch(perches[i]);
  }

  /* ── WebAudio (opt-in only) ───────────────────────────────────── */
  function getAudio() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) {} }
      return audioCtx;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { audioCtx = new AC(); } catch (e) { audioCtx = null; }
    return audioCtx;
  }

  function hoot() {
    var ctx = getAudio();
    if (!ctx) return;
    try {
      var t0 = ctx.currentTime;
      var out = ctx.createGain();
      out.gain.value = 0.0001;
      var filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      filter.Q.value = 0.7;
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(336, t0);
      osc.frequency.exponentialRampToValueAtTime(248, t0 + 0.42);
      var osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(168, t0);
      osc2.frequency.exponentialRampToValueAtTime(124, t0 + 0.42);
      var lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 5.4;
      var lfoGain = ctx.createGain();
      lfoGain.gain.value = 7;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(out);
      out.connect(ctx.destination);
      out.gain.setValueAtTime(0.0001, t0);
      out.gain.linearRampToValueAtTime(0.075, t0 + 0.08);
      out.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.58);
      osc.start(t0); osc2.start(t0); lfo.start(t0);
      osc.stop(t0 + 0.62); osc2.stop(t0 + 0.62); lfo.stop(t0 + 0.62);
      setTimeout(function () { try { out.disconnect(); filter.disconnect(); } catch (e) {} }, 800);
    } catch (e) {}
  }

  function caw(when, gainScale) {
    var ctx = getAudio();
    if (!ctx) return;
    try {
      var t0 = ctx.currentTime + (when || 0);
      var dur = 0.2;
      var out = ctx.createGain();
      out.gain.value = 0.0001;
      var band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.setValueAtTime(1050, t0);
      band.frequency.exponentialRampToValueAtTime(760, t0 + dur);
      band.Q.value = 1.1;
      var osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, t0);
      osc.frequency.exponentialRampToValueAtTime(290, t0 + dur);
      var osc2 = ctx.createOscillator();
      osc2.type = 'square';
      osc2.frequency.setValueAtTime(288, t0);
      osc2.frequency.exponentialRampToValueAtTime(196, t0 + dur);
      var g2 = ctx.createGain();
      g2.gain.value = 0.35;
      osc.connect(band);
      osc2.connect(g2);
      g2.connect(band);
      band.connect(out);
      out.connect(ctx.destination);
      var peak = 0.055 * (gainScale || 1);
      out.gain.setValueAtTime(0.0001, t0);
      out.gain.linearRampToValueAtTime(peak, t0 + 0.025);
      out.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.04);
      osc.start(t0); osc2.start(t0);
      osc.stop(t0 + dur + 0.06); osc2.stop(t0 + dur + 0.06);
      setTimeout(function () { try { out.disconnect(); band.disconnect(); g2.disconnect(); } catch (e) {} }, 700);
    } catch (e) {}
  }

  function cawChorus() {
    caw(0, 0.9);
    caw(0.16, 0.7);
    caw(0.29, 0.55);
  }

  function setSound(on) {
    soundOn = !!on;
    store('atlas-birds-sound', soundOn ? '1' : '0');
    var btn = doc.getElementById('birdSoundToggle');
    if (btn) {
      btn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
      var label = btn.querySelector('.bird-snd-label');
      if (label) label.textContent = soundOn ? 'BIRD SOUND · ON' : 'BIRD SOUND · OFF';
      btn.title = soundOn ? 'Mute bird hoots and caws' : 'Enable bird hoots and caws (off by default)';
    }
    if (soundOn) {
      getAudio();
      hoot();
    }
  }

  function createSoundButton() {
    if (doc.getElementById('birdSoundToggle')) return;
    var saved = store('atlas-birds-sound');
    var btn = doc.createElement('button');
    btn.type = 'button';
    btn.id = 'birdSoundToggle';
    btn.setAttribute('aria-pressed', 'false');
    btn.title = 'Enable bird hoots and caws (off by default)';
    btn.innerHTML =
      '<svg class="bird-snd-ico" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
        '<path d="M2 6h2.6L8 3v10L4.6 10H2z" fill="currentColor"/>' +
        '<path class="bird-snd-wave" d="M10.4 5.4a3.8 3.8 0 0 1 0 5.2M12.4 3.5a6.4 6.4 0 0 1 0 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/>' +
      '</svg>' +
      '<span class="bird-snd-label">BIRD SOUND · OFF</span>';
    btn.addEventListener('click', function () { setSound(!soundOn); });
    /* always a direct child of body: the chess top bar is sticky with a
       backdrop-filter, which would become the containing block for this
       fixed control and drag it over the brand */
    doc.body.appendChild(btn);
    if (saved === '1') {
      /* persisted opt-in only: never enable audio without a prior gesture */
      soundOn = true;
      btn.setAttribute('aria-pressed', 'true');
      var label = btn.querySelector('.bird-snd-label');
      if (label) label.textContent = 'BIRD SOUND · ON';
      btn.title = 'Mute bird hoots and caws';
    }
  }

  /* ── input listeners ──────────────────────────────────────────── */
  var eggBuffer = [];

  function bindEvents() {
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      /* owl heads steer from cached rects, so take a fresh measurement when
         the pointer first becomes active */
      if (!state.pointer.active) scheduleRectSync();
      state.pointer.x = e.clientX;
      state.pointer.y = e.clientY;
      state.pointer.active = true;
    }, { passive: true });

    root.addEventListener('pointerleave', function () {
      state.pointer.active = false;
    });
    window.addEventListener('blur', function () { state.pointer.active = false; });

    window.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') {
        state.pointer.x = e.clientX;
        state.pointer.y = e.clientY;
        state.pointer.active = true;
      }
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      scatterNear(e.clientX, e.clientY, 0.85);
      var hit = hitTestPerch(e.clientX, e.clientY);
      if (hit) reactPerch(hit);
    }, { passive: true });

    window.addEventListener('scroll', function () {
      state.scroll.y = window.scrollY || window.pageYOffset || 0;
      state.scroll.dirty = true;
      scheduleRectSync();
    }, { passive: true });

    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        resizeTimer = 0;
        resize();
        /* keep resident birds inside the new viewport */
        for (var i = 0; i < state.birds.length; i++) {
          var b = state.birds[i];
          if (!isFinite(b.x)) continue;
          if (b.x > state.w + 200) b.x = rand(0, state.w);
          if (b.y > state.h + 100) b.y = rand(state.h * 0.08, state.h * 0.7);
        }
      }, 120);
    }, { passive: true });

    document.addEventListener('visibilitychange', function () {
      refreshLowPower();
      setPerchesPaused(document.hidden);
      if (document.hidden) stopLoop();
      else { state.lastFrame = 0; if (!reduced()) startLoop(); }
    });

    /* low-power can also flip at runtime (class toggle or data-saver switch) */
    var conn = navigator.connection;
    if (conn && conn.addEventListener) {
      try { conn.addEventListener('change', refreshLowPower); } catch (e) {}
    }

    onMedia(reducedQuery, applyMotionMode);

    /* both index and chess dispatch 'atlas-theme', so no duplicate
       data-theme / class attribute observers are needed here */
    window.addEventListener('atlas-theme', function () {
      state.palette = readPalette();
    });

    /* keyboard easter egg: type 'crow' or press Ctrl+Shift+B */
    window.addEventListener('keydown', function (e) {
      if (e.defaultPrevented) return;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.key === 'B' || e.key === 'b')) {
        e.preventDefault();
        burst(null, null, 'hotkey');
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key && e.key.length === 1) {
        eggBuffer.push(e.key.toLowerCase());
        if (eggBuffer.length > 8) eggBuffer.shift();
        if (/crow$/.test(eggBuffer.join(''))) {
          eggBuffer.length = 0;
          burst(null, null, 'typed');
        }
      }
    });

    /* watch for newly injected cards / sections */
    if (window.MutationObserver) {
      var pending = 0;
      var HOST_SEL = 'section, .section, .proj, .proj-card, .card, .video-card, .ch-head, .ch-panel, .ch-board-area, .ch-top, .seq-item, .tarot-card';
      var mo = new MutationObserver(function (mutations) {
        var relevant = false;
        for (var i = 0; i < mutations.length && !relevant; i++) {
          var m = mutations[i];
          if (m.addedNodes && m.addedNodes.length) {
            for (var j = 0; j < m.addedNodes.length; j++) {
              var n = m.addedNodes[j];
              if (n.nodeType !== 1) continue;
              if (n.matches && (n.matches(HOST_SEL) || (n.querySelector && n.querySelector(HOST_SEL)))) {
                relevant = true;
                break;
              }
            }
          }
        }
        if (!relevant) return;
        if (pending) clearTimeout(pending);
        pending = setTimeout(function () { pending = 0; enhance(); }, 140);
      });
      mo.observe(doc.body, { childList: true, subtree: true });
      try {
        new MutationObserver(refreshLowPower).observe(root, { attributes: true, attributeFilter: ['class'] });
      } catch (e) {}
    }
  }

  /* ── boot ─────────────────────────────────────────────────────── */
  function boot() {
    if (state.booted) return;
    state.booted = true;
    if (!doc.body) return;

    state.legacyCrow = !!doc.getElementById('crowCanvas');
    refreshLowPower();
    state.palette = readPalette();

    var canvas = doc.getElementById('birdCanvas');
    if (!canvas) {
      canvas = doc.createElement('canvas');
      canvas.id = 'birdCanvas';
      canvas.setAttribute('aria-hidden', 'true');
      /* paint behind sections that share z-index 2 */
      doc.body.insertBefore(canvas, doc.body.firstChild);
    }
    state.canvas = canvas;
    if (state.legacyCrow) canvas.classList.add('bird-canvas--soft');
    try { state.ctx = canvas.getContext('2d'); } catch (e) { state.ctx = null; }

    resize();
    state.pointerSmooth.x = state.w / 2;
    state.pointerSmooth.y = state.h / 2;
    state.scroll.y = window.scrollY || window.pageYOffset || 0;
    state.scroll.ref = state.scroll.y;

    initFlock();
    enhance();
    createSoundButton();
    bindEvents();
    watchCanvasVisibility(canvas);

    if (!reduced()) {
      /* render one frame immediately so the sky is never empty */
      if (state.ctx) { render(performance.now()); }
      startLoop();
    }
  }

  /* ── public API ───────────────────────────────────────────────── */
  window.AtlasBirds = {
    burst: function (x, y) { burst(x, y, 'api'); },
    toggleSound: function (on) { setSound(on === undefined ? !soundOn : on); },
    refresh: function () { enhance(); scheduleRectSync(); },
    get perches() { return perches.length; }
  };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
