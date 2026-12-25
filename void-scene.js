/* ══════════════════════════════════════════════════════════════════
   ATLAS — THE VOID SCENE  (void-scene.js)
   Endless fogged void · a floating playground (childhood) · a line of
   walkers that crosses the bridge, circles the toys and climbs the
   monumental staircase into the gate/eye above (death). A luminous
   ring and horizontal thread bisect the two halves at the stair's
   midpoint.

   Self-bootstrapping IIFE. Works from file:// and any static server.
   No modules, no network, no external assets: every shape and texture
   is procedural. Uses the vendored Three.js r160 global (window.THREE).

   Public API:  window.AtlasVoid = { pause, resume, setQuality, ready }
   Hooks:       #roomCanvas (found or created), #roomToggle /
                #roomToggleLabel (soft -> sharp -> off), body.has-room,
                body.room-sharp, body[data-room-off="1"],
                html[data-theme="dark"|"light"], window 'atlas-theme'
                event, html.low-power, prefers-reduced-motion.

   Render resolution is native: the drawing buffer follows the canvas'
   own CSS box times min(devicePixelRatio, 2), so the scene is crisp on
   high-DPI screens. Two things lower it again — html.low-power, and an
   adaptive tier that steps the ratio down while frames stay slow. The
   loop runs only while the canvas is on screen, the tab is visible, fog
   is on and motion is allowed.
   ══════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  if (window.AtlasVoid && window.AtlasVoid.__atlasVoid) return;

  var PI = Math.PI, TAU = PI * 2;

  /* ── world layout (camera looks down -Z) ─────────────────────── */
  var ISLE = { cx: 0, cz: 0.8, r: 10.4 };
  var STAIR = { baseZ: -1.0, steps: 56, stepH: 0.30, stepD: 0.44, w: 5.0, topY: 16.8, rampRun: 24.43, rampRise: 16.5 };
  var LAND_LEN = 2.0;
  var SPLIT_Y = 8.5;
  var RING = { x: 0, y: 8.5, z: -11.3, r: 8.4 };
  var GATE_POS = { x: 0, y: STAIR.topY, z: -27.8 };
  var EYE_LOCAL = { x: 0, y: 7.0, z: 0.55 };
  var EYE_WORLD = { x: 0, y: GATE_POS.y + EYE_LOCAL.y };

  /* ── palettes, aligned with the site's paper / dark-cloth tokens ─ */
  var THEMES = {
    light: {
      fog: 0xd2d0cc, fogNear: 12, fogFar: 84,
      skyLow: 0xe6e3de, skyMid: 0xd4d2cf, skyHigh: 0xaaa7a2,
      accent: 0xffffff, accentAmt: 0.16, noise: 0.10,
      glow: 0xffffff, glowAmt: 0.22,
      seaA: 0xe7e4df, seaB: 0xc9c7c3, seaGlow: 0xffffff, seaAlpha: 0.92,
      canvasCss: '#d4d2cf'
    },
    dark: {
      fog: 0x0a1322, fogNear: 11, fogFar: 82,
      skyLow: 0x16263f, skyMid: 0x0c1830, skyHigh: 0x03060d,
      accent: 0x3f6ea8, accentAmt: 0.38, noise: 0.30,
      glow: 0x7fb2e6, glowAmt: 0.42,
      seaA: 0x13233c, seaB: 0x060d19, seaGlow: 0x3c68a4, seaAlpha: 0.95,
      canvasCss: '#070b14'
    }
  };

  /* Material palette. Each material is a flat silhouette colour; the
     two themes swap ink/bone so the same geometry reads on fog paper
     and on dark cloth. `additive` entries are light, not surfaces. */
  var MAT_DEFS = {
    equip:     { light: 0x17150f, dark: 0xece6d8 },
    equipDim:  { light: 0x57524b, dark: 0x93a6be },
    stone:     { light: 0xdfdcd6, dark: 0x172841 },
    rock:      { light: 0x8c8881, dark: 0x060d19 },
    stairBody: { light: 0xf8f6f1, dark: 0x1d304c },
    rail:      { light: 0x1a1813, dark: 0xd6dfea },
    treadCore: { light: 0x2a2620, dark: 0xd2e8fc, fog: false },
    treadGlow: { light: 0xffffff, dark: 0x8fc6f5, lightOp: 0.22, darkOp: 0.46, additive: true, transparent: true, fog: false, depthWrite: false },
    gate:      { light: 0x201d18, dark: 0x9aafc8 },
    voidMouth: { light: 0x4c4842, dark: 0x02040a, fog: false },
    eyeCore:   { light: 0xfbfaf6, dark: 0xd6ebff, fog: false },
    pupil:     { light: 0x08070a, dark: 0x02040a, fog: false },
    ringCore:  { light: 0x2e2b26, dark: 0xe2f1ff, fog: false },
    ringDim:   { light: 0x77726b, dark: 0x9dc4ec, fog: false },
    halo:      { light: 0xffffff, dark: 0x86b6e8, lightOp: 0.20, darkOp: 0.48, additive: true, transparent: true, fog: false, depthWrite: false },
    haloSoft:  { light: 0xffffff, dark: 0x6fa0d8, lightOp: 0.13, darkOp: 0.32, additive: true, transparent: true, fog: false, depthWrite: false },
    poolGlow:  { light: 0xffffff, dark: 0xefe4cb, lightOp: 0.62, darkOp: 0.5, additive: true, transparent: true, fog: false, depthWrite: false },
    moon:      { light: 0xece9e3, dark: 0x213553, fog: false },
    moonRing:  { light: 0xc9c5be, dark: 0x2b4162, fog: false },
    monument:  { light: 0x87827b, dark: 0x314565 },
    shadow:    { light: 0x0a0908, dark: 0x000000, lightOp: 0.20, darkOp: 0.42, transparent: true, depthWrite: false, fog: false },
    figure:    { light: 0x12100c, dark: 0xf3eee2, fog: true }
  };

  /* ── module state ─────────────────────────────────────────────── */
  var THREE = null;
  var renderer = null, scene = null, camera = null;
  var canvas = null;
  var skyMat = null, seaMat = null;
  var themeMats = [];
  var mats = {};
  var currentDark = false;
  var mqReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var reduced = !!(mqReduce && mqReduce.matches);
  var lowPowerClass = false;
  var booted = false;
  var active = false, rafId = 0, lastDraw = 0, lastNow = 0, elapsed = 0;
  var staticTime = 0.9;
  var quality = 'soft';
  var sharp = false, roomOff = false, userPaused = false;
  var ctxLost = false;

  /* ── resolution tiers ─────────────────────────────────────────── */
  /* Native device pixels are the baseline; the old 0.70 x min(dpr, 1.25)
     cap was what made the scene look soft. Below that ceiling only three
     things move the ratio: html.low-power, the SHARP supersample, and the
     adaptive tier that steps down while measured frames stay slow. */
  var DPR_CAP = 2;
  var RES_FLOOR = 0.6;                /* adaptive tier stops here */
  var MAX_PIXELS = 6000000;           /* desktop drawing-buffer budget */
  var MAX_PIXELS_MOB = 2400000;
  var MAX_PIXELS_LOW = 1400000;
  var resScale = 1;                   /* adaptive multiplier, only lowers */
  var appliedW = 0, appliedH = 0, appliedPR = 0, appliedDPR = 0;
  /* viewport gating: the canvas is fixed behind the page and the content
     below the hero is opaque, so the loop rests whenever #hero is away.
     Pages without a #hero stay always-in-view (chess.html, demo). */
  var HERO_MARGIN = 0.22;
  var heroInView = true;
  var readySettled = false, resolveReady = null;
  var ready = new Promise(function (res) { resolveReady = res; });

  /* scene objects that animate */
  var swings = [], roundabout = null, seesawPivot = null, kite = null, kiteTether = null, balloons = null;
  var gateGroup = null, gateHalo = null, eyeGroup = null, eyeLook = null;
  var poolMat = null;
  var ashSystems = [];
  /* particle drift integrates on alternating frames with carried dt */
  var partFlip = false, partCarry = 0;

  /* frame pacing / adaptive quality */
  var lastRaf = 0, rafGap = 16.7, drawCost = 0, slowStreak = 0;

  /* crowd */
  var FIG = null;
  var walkSamples = null, walkCount = 0, L_WALK = 0, S_WALK = 0, S_STAIR = 0, S_TOTAL = 0;
  var STAIR_LEN = Math.hypot(STAIR.rampRun, STAIR.rampRise);

  var SIZE_TMP = { v: null, s: null, c: null };
  var tmpLocal = null, tmpOut = null, tmpShadow = null, tmpV = null, tmpS = null, ZERO_M = null;

  /* camera state */
  var cam = { mx: 0, my: 0, mxT: 0, myT: 0, scroll: 0, tScroll: 0 };
  var mobView = false, maxScroll = 0, scrollTarget = 0;
  var mqDpr = null;

  /* ── small helpers ────────────────────────────────────────────── */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry32(0x1a71a5);
  function rr(a, b) { return a + (b - a) * rng(); }
  function pick(arr) { return arr[(rng() * arr.length) | 0]; }

  function onMedia(mq, fn) {
    if (!mq) return;
    if (mq.addEventListener) mq.addEventListener('change', fn);
    else if (mq.addListener) mq.addListener(fn);
  }

  /* ── geometry helpers ─────────────────────────────────────────── */
  var GEO = {};
  function unitBox() { return GEO.box || (GEO.box = new THREE.BoxGeometry(1, 1, 1)); }
  function unitSphere() { return GEO.sphere || (GEO.sphere = new THREE.SphereGeometry(1, 12, 8)); }
  function cylGeo(rt, rb, seg) {
    var k = 'c' + rt + '|' + rb + '|' + seg;
    return GEO[k] || (GEO[k] = new THREE.CylinderGeometry(rt, rb, 1, seg, 1));
  }
  function coneGeo(seg) {
    var k = 'k' + seg;
    return GEO[k] || (GEO[k] = new THREE.ConeGeometry(1, 1, seg, 1));
  }
  function torusGeo(R, tube, seg, arc) {
    var k = 't' + R + '|' + tube + '|' + seg + '|' + arc;
    return GEO[k] || (GEO[k] = new THREE.TorusGeometry(R, tube, 7, seg, arc));
  }

  function mat4(px, py, pz, rx, ry, rz, sx, sy, sz) {
    var m = new THREE.Matrix4();
    var q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0, 'XYZ'));
    if (sx === undefined) sx = 1;
    if (sy === undefined) sy = sx;
    if (sz === undefined) sz = sx;
    m.compose(new THREE.Vector3(px || 0, py || 0, pz || 0), q, new THREE.Vector3(sx, sy, sz));
    return m;
  }

  /* Merge transformed geometries into one BufferGeometry so a whole
     structure (stairs, bridge, playground piece, gate) is one draw
     call per material. MeshBasicMaterial needs only positions. */
  function mergeParts(parts) {
    var total = 0, i, j, prepared = [];
    for (i = 0; i < parts.length; i++) {
      var src = parts[i].geom;
      var g = src.index ? src.toNonIndexed() : src;
      var pos = g.attributes.position.array;
      prepared.push({ pos: pos, e: parts[i].matrix.elements });
      total += pos.length;
    }
    var merged = new Float32Array(total), off = 0;
    for (i = 0; i < prepared.length; i++) {
      var p = prepared[i].pos, e = prepared[i].e, n = p.length;
      /* inline affine transform (same as Matrix4.applyMatrix4) straight into
         the shared buffer: no per-part arrays, no per-vertex Vector3 churn */
      for (j = 0; j < n; j += 3) {
        var x = p[j], y = p[j + 1], z = p[j + 2];
        merged[off + j] = e[0] * x + e[4] * y + e[8] * z + e[12];
        merged[off + j + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        merged[off + j + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      off += n;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(merged, 3));
    geo.computeBoundingSphere();
    return geo;
  }

  /* Batch: collects primitives in parent-local space, builds one mesh
     per material key. Used for every static / semi-static structure. */
  function Batch(parent) { this.parent = parent; this.buckets = new Map(); }
  Batch.prototype.add = function (matKey, geom, matrix) {
    var b = this.buckets.get(matKey);
    if (!b) { b = []; this.buckets.set(matKey, b); }
    b.push({ geom: geom, matrix: matrix });
    return this;
  };
  Batch.prototype.box = function (matKey, w, h, d, x, y, z, rx, ry, rz) {
    return this.add(matKey, unitBox(), mat4(x, y, z, rx, ry, rz, w, h, d));
  };
  Batch.prototype.cyl = function (matKey, rt, rb, h, x, y, z, rx, ry, rz, seg) {
    return this.add(matKey, cylGeo(rt, rb, seg || 10), mat4(x, y, z, rx, ry, rz, 1, h, 1));
  };
  Batch.prototype.cone = function (matKey, r, h, x, y, z, rx, ry, rz, seg) {
    return this.add(matKey, coneGeo(seg || 8), mat4(x, y, z, rx, ry, rz, r, h, r));
  };
  Batch.prototype.sphere = function (matKey, r, x, y, z, sy) {
    return this.add(matKey, unitSphere(), mat4(x, y, z, 0, 0, 0, r, sy || r, r));
  };
  Batch.prototype.torus = function (matKey, R, tube, x, y, z, rx, ry, rz, arc, seg) {
    return this.add(matKey, torusGeo(R, tube, seg || 48, arc === undefined ? TAU : arc), mat4(x, y, z, rx, ry, rz, 1, 1, 1));
  };
  Batch.prototype.geom = function (matKey, geom, x, y, z, rx, ry, rz, sx, sy, sz) {
    return this.add(matKey, geom, mat4(x, y, z, rx, ry, rz, sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz));
  };
  Batch.prototype.build = function () {
    var self = this;
    this.buckets.forEach(function (parts, matKey) {
      var mesh = new THREE.Mesh(mergeParts(parts), getMat(matKey));
      self.parent.add(mesh);
    });
    this.buckets.clear();
    return this.parent;
  };

  /* ── materials ────────────────────────────────────────────────── */
  function registerMat(m, def) { m.userData.def = def; themeMats.push(m); return m; }

  function getMat(key) {
    if (mats[key]) return mats[key];
    var def = MAT_DEFS[key];
    if (!def) throw new Error('unknown material ' + key);
    var m = new THREE.MeshBasicMaterial({
      color: def.light,
      fog: def.fog !== false,
      transparent: !!def.transparent,
      opacity: def.lightOp !== undefined ? def.lightOp : 1,
      depthWrite: def.depthWrite !== false,
      blending: def.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: def.side === 'double' ? THREE.DoubleSide : THREE.FrontSide
    });
    mats[key] = registerMat(m, def);
    return m;
  }

  function makeGlowMat(key, sprite) {
    var def = MAT_DEFS[key];
    var params = {
      map: glowTex, color: def.light,
      transparent: true, opacity: def.lightOp !== undefined ? def.lightOp : 1,
      depthWrite: false, depthTest: true, fog: false,
      blending: def.additive ? THREE.AdditiveBlending : THREE.NormalBlending
    };
    var m = sprite ? new THREE.SpriteMaterial(params) : new THREE.MeshBasicMaterial(params);
    return registerMat(m, def);
  }

  function makeCutoutMat(tex) {
    var def = MAT_DEFS.figure;
    var m = new THREE.MeshBasicMaterial({
      map: tex, color: def.light, fog: true,
      transparent: true, alphaTest: 0.05, depthWrite: true, side: THREE.DoubleSide
    });
    return registerMat(m, def);
  }

  function addGlowSprite(key, x, y, z, w, h) {
    var s = new THREE.Sprite(makeGlowMat(key, true));
    s.position.set(x, y, z);
    s.scale.set(w, h, 1);
    return s;
  }

  /* ── procedural textures ──────────────────────────────────────── */
  var glowTex = null, dotTex = null, shadowTex = null;

  function canvasTex(c, mip) {
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    if (mip) {
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
    } else {
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
    }
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  }

  function makeGlowTex() {
    var cv = document.createElement('canvas'); cv.width = cv.height = 128;
    var x = cv.getContext('2d');
    var g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.6)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.16)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    return canvasTex(cv, true);
  }

  function makeDotTex() {
    var cv = document.createElement('canvas'); cv.width = cv.height = 32;
    var x = cv.getContext('2d');
    var g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 32, 32);
    return canvasTex(cv, true);
  }

  function makeShadowTex() {
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var x = cv.getContext('2d');
    var g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(0,0,0,0.72)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.34)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    return canvasTex(cv, true);
  }

  function silhouetteTexture(draw, w, h) {
    var cv = document.createElement('canvas');
    cv.width = w || 256; cv.height = h || 256;
    var g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff';
    draw(g, cv.width, cv.height);
    return canvasTex(cv, true);
  }

  /* Body cut-outs span world y 0.28H..1.06H (pivot at hip 0.47H), so
     the long coat hem overlaps the animated legs below it. */
  function makeBodyTexture(kind) {
    return silhouetteTexture(function (g) {
      if (kind === 'child') {
        g.beginPath(); g.arc(82, 64, 12, 0, TAU); g.fill();
        g.beginPath(); g.arc(174, 64, 12, 0, TAU); g.fill();
        g.beginPath(); g.ellipse(128, 46, 40, 37, 0, 0, TAU); g.fill();
        g.beginPath(); g.rect(116, 74, 24, 34); g.fill();
        g.beginPath();
        g.moveTo(86, 102);
        g.bezierCurveTo(78, 120, 78, 150, 72, 178);
        g.bezierCurveTo(66, 212, 60, 238, 58, 256);
        g.lineTo(198, 256);
        g.bezierCurveTo(196, 238, 190, 212, 184, 178);
        g.bezierCurveTo(178, 150, 178, 120, 170, 102);
        g.quadraticCurveTo(128, 86, 86, 102);
        g.closePath(); g.fill();
      } else if (kind === 'elder') {
        /* hooded, hunched wrap */
        g.beginPath();
        g.moveTo(96, 94);
        g.bezierCurveTo(82, 62, 104, 22, 138, 12);
        g.bezierCurveTo(178, 4, 204, 38, 194, 84);
        g.closePath(); g.fill();
        g.beginPath(); g.ellipse(148, 54, 30, 28, 0.12, 0, TAU); g.fill();
        g.beginPath();
        g.moveTo(74, 92);
        g.bezierCurveTo(56, 108, 42, 138, 38, 172);
        g.bezierCurveTo(30, 206, 24, 238, 22, 256);
        g.lineTo(224, 256);
        g.bezierCurveTo(220, 226, 208, 188, 190, 148);
        g.bezierCurveTo(182, 122, 172, 104, 160, 88);
        g.quadraticCurveTo(116, 68, 74, 92);
        g.closePath(); g.fill();
      } else {
        /* adult: brimmed hat, shoulders, long coat */
        g.beginPath(); g.rect(109, 0, 38, 16); g.fill();
        g.beginPath(); g.ellipse(128, 15, 46, 6, 0, 0, TAU); g.fill();
        g.beginPath(); g.ellipse(128, 39, 33, 29, 0, 0, TAU); g.fill();
        g.beginPath(); g.rect(114, 58, 28, 44); g.fill();
        g.beginPath();
        g.moveTo(70, 96);
        g.bezierCurveTo(60, 110, 58, 140, 52, 164);
        g.bezierCurveTo(44, 200, 34, 232, 30, 256);
        g.lineTo(226, 256);
        g.bezierCurveTo(222, 232, 212, 200, 204, 164);
        g.bezierCurveTo(198, 140, 196, 110, 186, 96);
        g.quadraticCurveTo(128, 76, 70, 96);
        g.closePath(); g.fill();
        g.beginPath(); g.ellipse(72, 110, 15, 24, 0.25, 0, TAU); g.fill();
        g.beginPath(); g.ellipse(184, 110, 15, 24, -0.25, 0, TAU); g.fill();
      }
    }, 256, 256);
  }

  function makeLegTexture() {
    return silhouetteTexture(function (g) {
      g.beginPath();
      g.moveTo(30, 0); g.lineTo(66, 0);
      g.bezierCurveTo(72, 70, 62, 150, 62, 212);
      g.lineTo(84, 222);
      g.quadraticCurveTo(90, 232, 84, 244);
      g.lineTo(34, 246);
      g.bezierCurveTo(30, 180, 26, 80, 30, 0);
      g.closePath(); g.fill();
    }, 96, 256);
  }

  function makeArmTexture() {
    return silhouetteTexture(function (g) {
      g.beginPath();
      g.moveTo(22, 0); g.lineTo(52, 0);
      g.lineTo(58, 176); g.lineTo(60, 214); g.lineTo(32, 226); g.lineTo(24, 176);
      g.closePath(); g.fill();
      g.beginPath(); g.ellipse(46, 226, 15, 20, 0, 0, TAU); g.fill();
    }, 80, 256);
  }

  /* Seated child on a swing (side view, chain side up-right). */
  function makeSitTexture() {
    return silhouetteTexture(function (g) {
      g.lineWidth = 24; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(96, 108); g.lineTo(56, 112); g.lineTo(48, 140); g.stroke();
      g.beginPath(); g.moveTo(98, 106); g.lineTo(112, 56); g.stroke();
      g.beginPath(); g.moveTo(110, 60); g.lineTo(136, 16); g.stroke();
      g.beginPath(); g.ellipse(118, 30, 22, 22, 0, 0, TAU); g.fill();
    }, 160, 160);
  }

  /* ── shape / arch helpers ─────────────────────────────────────── */
  function archShape(halfW, legH, apexH, holeHalfW, holeLegH, holeApexH) {
    /* pointed gothic arch: steep shoulders converging on a crisp apex */
    var s = new THREE.Shape();
    s.moveTo(-halfW, 0);
    s.lineTo(-halfW, legH);
    s.quadraticCurveTo(-halfW * 0.5, apexH * 0.86, 0, apexH);
    s.quadraticCurveTo(halfW * 0.5, apexH * 0.86, halfW, legH);
    s.lineTo(halfW, 0);
    s.lineTo(-halfW, 0);
    if (holeHalfW) {
      var h = new THREE.Path();
      h.moveTo(-holeHalfW, 0);
      h.lineTo(-holeHalfW, holeLegH);
      h.quadraticCurveTo(-holeHalfW * 0.5, holeApexH * 0.86, 0, holeApexH);
      h.quadraticCurveTo(holeHalfW * 0.5, holeApexH * 0.86, holeHalfW, holeLegH);
      h.lineTo(holeHalfW, 0);
      h.lineTo(-holeHalfW, 0);
      s.holes.push(h);
    }
    return s;
  }

  function archExtrudeGeo(halfW, legH, apexH, holeHalfW, holeLegH, holeApexH, depth) {
    var geo = new THREE.ExtrudeGeometry(archShape(halfW, legH, apexH, holeHalfW, holeLegH, holeApexH), {
      depth: depth, bevelEnabled: false, curveSegments: 10
    });
    geo.translate(0, 0, -depth / 2);
    return geo;
  }

  function archHoleGeo(halfW, legH, apexH) {
    return new THREE.ShapeGeometry(archShape(halfW, legH, apexH, 0, 0, 0), 12);
  }

  function lensGeo(w, h) {
    var s = new THREE.Shape();
    s.moveTo(-w, 0);
    s.quadraticCurveTo(0, h * 2, w, 0);
    s.quadraticCurveTo(0, -h * 2, -w, 0);
    return new THREE.ShapeGeometry(s, 14);
  }

  /* ── tiny 3D figures (merged single-geometry background people) ── */
  var TINY = {};
  function tinyGeo(pose) {
    if (TINY[pose]) return TINY[pose];
    var parts = [];
    function add(geom, m) { parts.push({ geom: geom, matrix: m }); }
    var i;
    if (pose === 'sit') {
      for (i = -1; i <= 1; i += 2) {
        add(cylGeo(0.075, 0.075, 8), mat4(i * 0.095, 0.56, 0.2, PI / 2, 0, 0, 1, 0.44, 1)); // thigh
        add(cylGeo(0.062, 0.062, 8), mat4(i * 0.095, 0.3, 0.4, 0, 0, 0, 1, 0.5, 1));        // shin
        add(unitBox(), mat4(i * 0.095, 0.045, 0.45, 0, 0, 0, 0.11, 0.09, 0.22));            // foot
        add(cylGeo(0.048, 0.048, 6), mat4(i * 0.21, 0.92, 0.14, 1.05, 0, 0, 1, 0.46, 1));  // arm
      }
      add(cylGeo(0.115, 0.17, 8), mat4(0, 0.84, 0, 0, 0, 0, 1, 0.58, 1)); // torso
      add(unitSphere(), mat4(0, 1.27, 0, 0, 0, 0, 0.125, 0.135, 0.125));  // head
    } else if (pose === 'reach') {
      for (i = -1; i <= 1; i += 2) {
        add(cylGeo(0.07, 0.06, 8), mat4(i * 0.09, 0.42, 0, 0, 0, 0, 1, 0.84, 1));            // leg
        add(cylGeo(0.045, 0.04, 6), mat4(i * 0.22, 1.42, 0, 0, 0, i * 2.55, 1, 0.56, 1));  // arm up
      }
      add(cylGeo(0.12, 0.17, 8), mat4(0, 1.1, 0.06, 0.12, 0, 0, 1, 0.6, 1));
      add(unitSphere(), mat4(0, 1.58, 0.1, 0, 0, 0, 0.12, 0.13, 0.12));
    } else {
      for (i = -1; i <= 1; i += 2) {
        add(cylGeo(0.075, 0.06, 8), mat4(i * 0.085, 0.42, 0, 0, 0, 0, 1, 0.86, 1));
        add(cylGeo(0.048, 0.042, 6), mat4(i * 0.225, 1.12, 0, 0, 0, i * 0.13, 1, 0.56, 1));
      }
      add(unitBox(), mat4(-0.085, 0.035, 0.05, 0, 0, 0, 0.11, 0.07, 0.24));
      add(unitBox(), mat4(0.085, 0.035, 0.05, 0, 0, 0, 0.11, 0.07, 0.24));
      add(cylGeo(0.12, 0.185, 8), mat4(0, 1.12, 0, 0, 0, 0, 1, 0.64, 1));
      add(unitSphere(), mat4(0, 1.6, 0, 0, 0, 0, 0.125, 0.135, 0.125));
    }
    TINY[pose] = mergeParts(parts);
    return TINY[pose];
  }
  function tinyMesh(pose, h, matKey) {
    var m = new THREE.Mesh(tinyGeo(pose), getMat(matKey || 'equip'));
    m.scale.setScalar(h / 1.76);
    return m;
  }

  /* ══════════════════════════════════════════════════════════════
     SCENE CONSTRUCTION
     ══════════════════════════════════════════════════════════════ */

  /* ── sky backdrop: two halves split at SPLIT_Y + drifting fog ──── */
  function buildSky() {
    skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uLow: { value: new THREE.Color() },
        uMid: { value: new THREE.Color() },
        uHigh: { value: new THREE.Color() },
        uAccent: { value: new THREE.Color() },
        uGlow: { value: new THREE.Color() },
        uGlowPos: { value: new THREE.Vector2(EYE_WORLD.x, EYE_WORLD.y) },
        uSplit: { value: SPLIT_Y },
        uTime: { value: 0 },
        uGlowAmt: { value: 0.2 },
        uAccentAmt: { value: 0.15 },
        uNoise: { value: 0.12 },
        uDetail: { value: 1 }
      },
      vertexShader: [
        'varying vec3 vWorld;',
        'void main(){',
        '  vec4 wp = modelMatrix * vec4(position, 1.0);',
        '  vWorld = wp.xyz;',
        '  gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uLow; uniform vec3 uMid; uniform vec3 uHigh; uniform vec3 uAccent; uniform vec3 uGlow;',
        'uniform vec2 uGlowPos; uniform float uSplit; uniform float uTime; uniform float uGlowAmt; uniform float uAccentAmt; uniform float uNoise; uniform float uDetail;',
        'varying vec3 vWorld;',
        'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }',
        'float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y); }',
        'float fbm(vec2 p){ float a = 0.5; float s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.07 + vec2(11.3, 7.1); a *= 0.5; } return s; }',
        'void main(){',
        '  float y = vWorld.y;',
        '  vec3 col = mix(uMid, uHigh, smoothstep(uSplit, uSplit + 58.0, y));',
        '  col = mix(col, uLow, smoothstep(uSplit + 5.0, uSplit - 30.0, y));',
        '  vec2 p = vec2(vWorld.x * 0.013, y * 0.05);',
        '  float n = fbm(p + vec2(uTime * 0.011, -uTime * 0.0035));',
        /* the detail layer is one octave, not a second full fbm(): the sky
           covers every pixel, so that loop was the scene's costliest shader */
        '  float n2 = uDetail > 0.5 ? vnoise(p * 2.3 + vec2(-uTime * 0.018, uTime * 0.006) + 4.7) : n;',
        '  float clouds = (n * 0.62 + n2 * 0.38 - 0.5) * 2.0;',
        '  float band = exp(-pow((y - uSplit) / 24.0, 2.0));',
        '  col *= 1.0 + clouds * uNoise * (0.45 + 0.75 * band);',
        '  col = mix(col, uAccent, exp(-abs(y - uSplit) / 1.9) * uAccentAmt);',
        '  float d = distance(vWorld.xy, uGlowPos);',
        '  col += uGlow * (uGlowAmt * exp(-d * d / 520.0) * (0.88 + 0.12 * sin(uTime * 0.6)));',
        '  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);',
        '  #include <colorspace_fragment>',
        '}'
      ].join('\n'),
      depthWrite: false, depthTest: false, fog: false
    });
    var sky = new THREE.Mesh(new THREE.PlaneGeometry(680, 460), skyMat);
    sky.position.set(0, 80, -175);
    sky.frustumCulled = false;
    sky.renderOrder = -100;
    scene.add(sky);
  }

  /* ── cloud sea below the island (bottomless abyss) ─────────────── */
  function buildSea() {
    seaMat = new THREE.ShaderMaterial({
      uniforms: {
        uSeaA: { value: new THREE.Color() },
        uSeaB: { value: new THREE.Color() },
        uSeaGlow: { value: new THREE.Color() },
        uTime: { value: 0 },
        uAlpha: { value: 0.92 },
        uNoise: { value: 0.1 },
        uDetail: { value: 1 }
      },
      vertexShader: skyMat.vertexShader,
      fragmentShader: [
        'uniform vec3 uSeaA; uniform vec3 uSeaB; uniform vec3 uSeaGlow; uniform float uTime; uniform float uAlpha; uniform float uNoise; uniform float uDetail;',
        'varying vec3 vWorld;',
        'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }',
        'float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y); }',
        'float fbm(vec2 p){ float a = 0.5; float s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.07 + vec2(11.3, 7.1); a *= 0.5; } return s; }',
        'void main(){',
        '  vec2 p = vWorld.xz * 0.016;',
        '  float n = fbm(p + vec2(uTime * 0.014, uTime * 0.009));',
        '  float n2 = uDetail > 0.5 ? vnoise(p * 2.4 - vec2(uTime * 0.022, -uTime * 0.008) + 3.1) : n;',
        '  float c = smoothstep(0.28, 0.78, n * 0.62 + n2 * 0.38);',
        '  vec3 col = mix(uSeaA, uSeaB, c);',
        '  float r = length(vWorld.xz - vec2(0.0, 0.8));',
        '  float fade = (1.0 - smoothstep(80.0, 270.0, r)) * smoothstep(8.0, 17.0, r);',
        '  col += uSeaGlow * exp(-r * r / 720.0) * 0.55;',
        '  col += vec3((n2 - 0.5) * uNoise);',
        '  gl_FragColor = vec4(max(col, vec3(0.0)), fade * uAlpha);',
        '  #include <colorspace_fragment>',
        '}'
      ].join('\n'),
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide
    });
    var sea = new THREE.Mesh(new THREE.PlaneGeometry(720, 720), seaMat);
    sea.rotation.x = -PI / 2;
    sea.position.set(0, -10.0, -60);
    sea.renderOrder = 2;
    sea.frustumCulled = false;
    scene.add(sea);
  }

  /* ── island + bridge + staircase + distant architecture ────────── */
  function buildWorld(world) {
    var i, a;

    /* island platform */
    world.cyl('stone', ISLE.r, ISLE.r, 0.7, ISLE.cx, -0.35, ISLE.cz, 0, 0, 0, 72);
    world.torus('equipDim', ISLE.r + 0.02, 0.07, ISLE.cx, 0.02, ISLE.cz, PI / 2, 0, 0, TAU, 120);
    world.torus('equipDim', ISLE.r - 1.15, 0.035, ISLE.cx, 0.03, ISLE.cz, PI / 2, 0, 0, TAU, 120);
    /* faceted underside, tapering to a point in the cloud sea */
    world.cyl('rock', ISLE.r - 0.1, 3.6, 7.2, ISLE.cx, -4.25, ISLE.cz, 0, 0, 0, 11);
    world.cyl('rock', 3.6, 0.4, 8.5, ISLE.cx, -12.0, ISLE.cz, 0, 0, 0, 9);
    var chunks = [[-6.2, -3.4, -2.0, 1.5], [5.6, -4.6, 2.4, 1.2], [2.0, -2.6, -6.0, 1.0], [-2.8, -5.6, 5.0, 0.9], [7.8, -2.6, -1.0, 0.8]];
    for (i = 0; i < chunks.length; i++) {
      var c = chunks[i];
      world.sphere('rock', c[3], c[0], c[1], c[2], c[3] * 1.4);
    }

    /* walk curve samples (shared with the crowd) */
    var curve = new THREE.CatmullRomCurve3(walkPathPoints(), false, 'centripetal');
    L_WALK = curve.getLength();
    walkCount = 380;
    walkSamples = { pos: curve.getSpacedPoints(walkCount - 1), nx: new Float32Array(walkCount), nz: new Float32Array(walkCount) };
    for (i = 0; i < walkCount; i++) {
      var pa = walkSamples.pos[Math.max(0, i - 1)], pb = walkSamples.pos[Math.min(walkCount - 1, i + 1)];
      var tx = pb.x - pa.x, tz = pb.z - pa.z, tl = Math.hypot(tx, tz) || 1;
      walkSamples.nx[i] = -tz / tl; walkSamples.nz[i] = tx / tl;
    }
    S_WALK = L_WALK; S_STAIR = S_WALK + STAIR_LEN; S_TOTAL = S_STAIR + LAND_LEN;

    /* bridge: deck + curbs + piers + lamp posts, from the mist to the island */
    var lastOutside = 0, step = 3;
    for (i = 0; i < walkCount; i++) {
      var q = walkSamples.pos[i];
      var dx = q.x - ISLE.cx, dz = q.z - ISLE.cz;
      if (dx * dx + dz * dz > (ISLE.r - 0.12) * (ISLE.r - 0.12)) lastOutside = i; else break;
    }
    for (i = 0; i < lastOutside; i += step) {
      var i1 = Math.min(lastOutside, i + step);
      var a0 = walkSamples.pos[i], a1 = walkSamples.pos[i1];
      var sx = a1.x - a0.x, sz = a1.z - a0.z, sl = Math.hypot(sx, sz);
      if (sl < 0.01) continue;
      var mx = (a0.x + a1.x) / 2, mz = (a0.z + a1.z) / 2, my = (a0.y + a1.y) / 2;
      var ry = Math.atan2(sx, sz);
      world.box('stone', 2.5, 0.34, sl + 0.24, mx, my - 0.17, mz, 0, ry, 0);
      world.box('equipDim', 0.14, 0.16, sl + 0.24, mx + Math.cos(ry) * 1.22, my + 0.07, mz - Math.sin(ry) * 1.22, 0, ry, 0);
      world.box('equipDim', 0.14, 0.16, sl + 0.24, mx - Math.cos(ry) * 1.22, my + 0.07, mz + Math.sin(ry) * 1.22, 0, ry, 0);
    }
    /* viaduct piers + lamps */
    var pierEvery = 26;
    for (i = 6; i < lastOutside; i += pierEvery) {
      var p = walkSamples.pos[i];
      world.box('rock', 1.5, 9.0, 1.5, p.x, -4.7, p.z);
      world.box('rock', 2.0, 0.34, 2.0, p.x, -0.34, p.z);
      var nx = walkSamples.nx[i], nz = walkSamples.nz[i];
      for (var sgn = -1; sgn <= 1; sgn += 2) {
        var lx = p.x + nx * 1.34 * sgn, lz = p.z + nz * 1.34 * sgn;
        world.box('equipDim', 0.08, 2.1, 0.08, lx, 1.05, lz);
        world.sphere('treadCore', 0.11, lx, 2.2, lz);
      }
    }

    /* monumental staircase: floating stone treads, glowing noses, parapets */
    var n = STAIR.steps, stepH = STAIR.stepH, stepD = STAIR.stepD, w = STAIR.w;
    for (i = 0; i < n; i++) {
      var top = (i + 1) * stepH;
      var fz = STAIR.baseZ - i * stepD;
      world.box('stairBody', w, 0.17, stepD + 0.04, 0, top - 0.085, fz - stepD / 2 + 0.02);
      world.box('treadCore', w + 0.02, 0.05, 0.065, 0, top - 0.012, fz + 0.012);
      world.box('treadGlow', w + 0.04, 0.11, 0.035, 0, top - 0.02, fz + 0.045);
      if (i % 2 === 0) world.box('equipDim', w * 0.14, 0.018, stepD * 0.42, 0, top + 0.004, fz - stepD * 0.5);
    }
    var slope = Math.atan2(STAIR.rampRise, STAIR.rampRun);
    var stairMidZ = STAIR.baseZ - STAIR.rampRun / 2;
    var stairMidY = 0.30 + STAIR.rampRise / 2;
    for (var side = -1; side <= 1; side += 2) {
      var px = side * (w / 2 + 0.20);
      world.box('rail', 0.24, 0.46, 30.4, side * (w / 2 - 0.16), stairMidY - 0.34, stairMidZ, slope, 0, 0); // stringer
      world.box('rail', 0.32, 0.86, 30.9, px + side * 0.16, stairMidY + 0.42, stairMidZ, slope, 0, 0);        // parapet
      world.box('treadCore', 0.42, 0.075, 31.0, px + side * 0.16, stairMidY + 0.88, stairMidZ, slope, 0, 0);  // cap rail
    }
    for (i = 0; i < n; i += 8) {
      var ptop = (i + 1) * stepH, pz2 = STAIR.baseZ - i * stepD - stepD / 2;
      for (side = -1; side <= 1; side += 2) {
        world.box('rail', 0.17, 1.5, 0.17, side * (w / 2 + 0.36), ptop + 0.75, pz2);
        world.sphere('treadCore', 0.15, side * (w / 2 + 0.36), ptop + 1.62, pz2);
      }
    }
    /* stair foot newels */
    for (side = -1; side <= 1; side += 2) {
      world.box('rail', 0.3, 1.7, 0.3, side * (w / 2 + 0.36), 0.85, STAIR.baseZ + 0.06);
      world.sphere('treadCore', 0.22, side * (w / 2 + 0.36), 1.9, STAIR.baseZ + 0.06);
    }
    /* landing at the top + pier under it */
    world.box('stairBody', 7.8, 0.34, 4.4, 0, STAIR.topY - 0.17, -27.5);
    world.box('treadCore', 7.9, 0.055, 0.075, 0, STAIR.topY - 0.01, -25.38);
    world.box('treadGlow', 7.9, 0.12, 0.035, 0, STAIR.topY - 0.02, -25.34);
    world.box('rock', 4.8, 8.8, 2.6, 0, STAIR.topY - 4.9, -28.0);
    world.cyl('rock', 2.2, 0.3, 6.0, 0, 3.9, -28.0, 0, 0, 0, 8);
    for (side = -1; side <= 1; side += 2) {
      world.box('rail', 0.3, 1.6, 0.3, side * 3.55, STAIR.topY + 0.8, -25.62);
      world.sphere('treadCore', 0.22, side * 3.55, STAIR.topY + 1.72, -25.62);
    }

    /* colossal nave pillars flanking the stair, rising from the cloud sea */
    for (side = -1; side <= 1; side += 2) {
      for (i = 0; i < 6; i++) {
        var pxp = side * (12.9 + i * 2.2), pzp = -10.8 - i * 5.2;
        var hp = 11.5 + ((i * 3 + (side > 0 ? 2 : 0)) % 4) * 2.1;
        world.box('monument', 1.35, hp + 14, 1.35, pxp, (hp - 14) / 2, pzp);
        world.box('monument', 1.8, 0.55, 1.8, pxp, hp, pzp);
        world.cone('monument', 1.0, 2.7, pxp, hp + 1.65, pzp, 0, PI / 4, 0, 4);
        world.box('monument', 1.75, 0.7, 1.75, pxp, -1.2, pzp);
      }
    }
    /* distant broken arches, apse and rings fading into the fog */
    var archBig = archExtrudeGeo(4.2, 7.2, 12.2, 2.5, 5.9, 9.7, 0.9);
    var arches = [
      [-18.5, -2.5, -24.0, 0.55, 1.45],
      [19.5, -2.5, -28.0, -0.5, 1.6],
      [-23.0, 3.0, -40.0, 0.3, 2.0],
      [24.0, 5.0, -43.0, -0.3, 2.15],
      [0, 9.5, -39.0, 0, 2.1]
    ];
    for (i = 0; i < arches.length; i++) {
      var ar = arches[i];
      world.geom('monument', archBig, ar[0], ar[1], ar[2], 0, ar[3], 0, ar[4], ar[4], ar[4]);
    }
    world.torus('monument', 8.5, 0.2, -21, 15, -32, 0.35, 0.55, 0.2, TAU, 80);
    world.torus('monument', 10.5, 0.22, 20, 25, -42, -0.25, -0.5, 0.15, TAU, 80);
    /* distant floating islets */
    var isles = [[-24, 5, -34, 2.4], [26, 9, -40, 2.9], [-11, 15, -48, 2.0]];
    for (i = 0; i < isles.length; i++) {
      var ti = isles[i];
      world.cyl('monument', ti[3], ti[3], 0.4, ti[0], ti[1], ti[2], 0, 0, 0, 9);
      world.cyl('monument', ti[3] * 0.95, 0.1, ti[3] * 1.9, ti[0], ti[1] - ti[3] * 0.95 - 0.2, ti[2], 0, 0, 0, 7);
      world.box('monument', 0.12, 2.2, 0.12, ti[0] - ti[3] * 0.5, ti[1] + 1.3, ti[2]);
      world.box('monument', 0.12, 2.2, 0.12, ti[0] + ti[3] * 0.5, ti[1] + 1.3, ti[2]);
      world.box('monument', ti[3] + 0.2, 0.12, 0.12, ti[0], ti[1] + 2.4, ti[2]);
    }
  }

  function walkPathPoints() {
    /* Two-phase closed-by-wrap route: far bridge -> island front arc ->
       around the right rim -> stair foot. All inside/along the isle. */
    var P = [
      [-47.0, 0.00, -22.6],
      [-38.0, 0.00, -16.4],
      [-29.0, 0.00, -9.6],
      [-20.0, 0.00, -2.8],
      [-13.0, 0.00, 1.6],
      [-8.6, 0.06, 4.6],
      [-3.6, 0.16, 5.8],
      [2.8, 0.16, 5.9],
      [8.2, 0.16, 3.7],
      [9.4, 0.16, 0.1],
      [6.8, 0.16, -1.9],
      [4.0, 0.16, -0.35],
      [1.6, 0.16, 0.0],
      [0.15, 0.26, -0.55],
      [0.0, 0.30, -1.02]
    ];
    var out = [];
    for (var i = 0; i < P.length; i++) out.push(new THREE.Vector3(P[i][0], P[i][1], P[i][2]));
    return out;
  }

  function sampleWalk(s, out) {
    var f = clamp(s / L_WALK, 0, 1) * (walkCount - 1);
    var i0 = Math.floor(f), i1 = i0 + 1; if (i1 > walkCount - 1) i1 = walkCount - 1;
    var t = f - i0;
    var a = walkSamples.pos[i0], b = walkSamples.pos[i1];
    out.x = a.x + (b.x - a.x) * t;
    out.y = a.y + (b.y - a.y) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.nx = walkSamples.nx[i0] + (walkSamples.nx[i1] - walkSamples.nx[i0]) * t;
    out.nz = walkSamples.nz[i0] + (walkSamples.nz[i1] - walkSamples.nz[i0]) * t;
    return out;
  }

  /* ── playground equipment (each returns an animatable group) ───── */
  function buildSwingSet() {
    var g = new THREE.Group();
    var b = new Batch(g);
    var beamY = 3.05, halfW = 2.25, spread = 0.85;
    var ang = Math.atan2(spread, beamY);
    var legLen = Math.hypot(beamY, spread) + 0.16;
    b.box('equip', 4.9, 0.16, 0.16, 0, beamY, 0);
    b.box('equipDim', 5.1, 0.06, 0.06, 0, beamY + 0.11, 0);
    for (var s = -1; s <= 1; s += 2) {
      var x = s * halfW;
      for (var zs = -1; zs <= 1; zs += 2) {
        b.box('equip', 0.13, legLen, 0.13, x, beamY / 2, zs * spread / 2, -zs * ang, 0, 0);
      }
      b.box('equip', 0.2, 0.14, 0.6, x, 0.07, 0);
      b.sphere('equipDim', 0.12, x, beamY + 0.14, 0);
    }
    b.box('equipDim', 0.08, 0.08, spread * 1.7, -halfW, 1.15, 0);
    b.box('equipDim', 0.08, 0.08, spread * 1.7, halfW, 1.15, 0);
    b.box('equipDim', 4.2, 0.07, 0.07, 0, 1.15, -spread / 2, 0, 0, 0);
    b.box('equipDim', 4.2, 0.07, 0.07, 0, 1.15, spread / 2, 0, 0, 0);
    b.build();

    var sitTex = makeSitTexture();
    var sitMat = makeCutoutMat(sitTex);
    var sitGeo = new THREE.PlaneGeometry(1, 1);
    var swingsList = [];
    var xs = [-1.45, 0, 1.45], amp = [0.30, 0.24, 0.34], spd = [1.22, 1.44, 1.10], off = [0.3, 1.9, 3.7];
    for (var i = 0; i < 3; i++) {
      var pivot = new THREE.Group();
      pivot.position.set(xs[i], beamY - 0.07, 0);
      var sb = new Batch(pivot);
      var chain = 2.02;
      for (var c = -1; c <= 1; c += 2) sb.box('equipDim', 0.032, chain, 0.032, c * 0.33, -chain / 2, 0);
      sb.box('equip', 0.86, 0.085, 0.34, 0, -chain, 0);
      sb.build();
      if (i !== 1) {
        var child = new THREE.Mesh(sitGeo, sitMat);
        child.position.set(0.04, -chain + 0.24, 0.035);
        child.scale.set(1.0, 1.0, 1);
        pivot.add(child);
      }
      g.add(pivot);
      swingsList.push({ obj: pivot, amp: amp[i], spd: spd[i], off: off[i] });
    }
    return { group: g, swings: swingsList };
  }

  function buildSlide() {
    var g = new THREE.Group();
    var b = new Batch(g);
    var ph = 2.6;
    var corners = [[-0.68, -0.68], [0.68, -0.68], [-0.68, 0.68], [0.68, 0.68]];
    for (var i = 0; i < corners.length; i++) {
      b.box('equip', 0.12, ph + 1.15, 0.12, corners[i][0], (ph + 1.15) / 2, corners[i][1]);
    }
    b.box('equip', 1.62, 0.12, 1.62, 0, ph, 0);
    b.box('equip', 1.62, 0.075, 0.075, 0, ph + 0.86, -0.74);
    b.box('equip', 1.62, 0.075, 0.075, 0, ph + 0.86, 0.74);
    b.box('equip', 0.075, 0.075, 1.5, -0.74, ph + 0.86, 0);
    b.box('equip', 0.075, 0.075, 1.5, 0.74, ph + 0.86, 0);
    b.box('equipDim', 1.72, 0.07, 1.72, 0, ph + 1.16, 0);
    /* ladder on the -X face */
    var lx0 = -1.78, lx1 = -0.84, lAng = Math.atan2(lx1 - lx0, ph);
    for (var zs = -1; zs <= 1; zs += 2) {
      b.box('equip', 0.085, Math.hypot(ph, lx1 - lx0) + 0.15, 0.085, (lx0 + lx1) / 2, ph / 2, zs * 0.4, 0, 0, lAng);
    }
    for (var r = 1; r <= 6; r++) {
      var t = r / 7;
      b.box('equipDim', 0.07, 0.06, 0.86, lerp(lx0, lx1, t), t * ph, 0);
    }
    /* curved chute descending toward +X */
    var x0 = 0.82, y0 = ph - 0.05, x1 = 4.25, y1 = 0.44, segs = 9;
    function chuteY(t) { return y0 - Math.pow(t, 1.15) * (y0 - y1); }
    for (var k = 0; k < segs; k++) {
      var t0 = k / segs, t1 = (k + 1) / segs;
      var xa = x0 + (x1 - x0) * t0, xb = x0 + (x1 - x0) * t1;
      var ya = chuteY(t0), yb = chuteY(t1);
      var segLen = Math.hypot(xb - xa, yb - ya), sa = Math.atan2(yb - ya, xb - xa);
      b.box('equip', segLen * 1.06, 0.09, 1.04, (xa + xb) / 2, (ya + yb) / 2, 0, 0, 0, sa);
      for (var w2 = -1; w2 <= 1; w2 += 2) {
        b.box('equip', segLen * 1.06, 0.24, 0.06, (xa + xb) / 2, (ya + yb) / 2 + 0.14, w2 * 0.53, 0, 0, sa);
      }
    }
    b.box('equip', 0.95, 0.09, 1.04, 4.5, 0.35, 0, 0, 0, -0.06);
    b.build();
    var kid = tinyMesh('stand', 0.92);
    kid.position.set(-0.15, ph + 0.07, -0.2);
    kid.rotation.y = -0.6;
    g.add(kid);
    return g;
  }

  function buildRoundabout() {
    var g = new THREE.Group();
    var b = new Batch(g);
    var R = 1.95;
    b.cyl('equipDim', R * 1.05, R * 1.05, 0.08, 0, 0.1, 0, 0, 0, 0, 30);
    b.cyl('equip', R, R, 0.16, 0, 0.2, 0, 0, 0, 0, 30);
    b.cyl('equip', 0.15, 0.18, 1.6, 0, 1.05, 0, 0, 0, 0, 10);
    for (var i = 0; i < 6; i++) {
      var a = i * TAU / 6;
      b.box('equip', 1.82, 0.075, 0.075, Math.cos(a) * 0.98, 1.33, Math.sin(a) * 0.98, 0, -a, 0);
      b.box('equip', 0.07, 0.9, 0.07, Math.cos(a) * R * 0.94, 0.74, Math.sin(a) * R * 0.94);
      b.box('equipDim', 0.05, 0.05, 0.86, Math.cos(a) * R * 0.94, 0.72, Math.sin(a) * R * 0.94, 0, -a, 0);
    }
    b.cone('equip', 1.3, 0.66, 0, 2.08, 0, 0, 0, 0, 10);
    b.torus('equip', 1.06, 0.05, 0, 1.78, 0, PI / 2, 0, 0, TAU, 30);
    b.sphere('equip', 0.14, 0, 2.52, 0);
    b.build();
    var riders = [[1.15, 0.6, 0.95], [1.22, 2.6, 0.86], [1.05, 4.3, 0.9]];
    for (var j = 0; j < riders.length; j++) {
      var rd = riders[j];
      var m = tinyMesh('stand', rd[2]);
      m.position.set(Math.cos(rd[1]) * rd[0], 0.28, Math.sin(rd[1]) * rd[0]);
      m.rotation.y = -rd[1];
      g.add(m);
    }
    return g;
  }

  function buildSeesaw() {
    var g = new THREE.Group();
    var b = new Batch(g);
    for (var s = -1; s <= 1; s += 2) {
      b.box('equip', 0.11, 1.08, 0.52, s * 0.24, 0.46, 0, 0, 0, s * 0.5);
    }
    b.box('equipDim', 0.62, 0.09, 0.12, 0, 0.28, 0.3);
    b.box('equipDim', 0.62, 0.09, 0.12, 0, 0.28, -0.3);
    b.box('equipDim', 0.42, 0.09, 0.7, 0, 0.72, 0);
    b.build();

    var pivot = new THREE.Group();
    pivot.position.set(0, 0.86, 0);
    var pb = new Batch(pivot);
    pb.box('equip', 4.35, 0.13, 0.5, 0, 0.05, 0);
    for (var e = -1; e <= 1; e += 2) {
      var x = e * 1.78;
      pb.box('equip', 0.46, 0.07, 0.54, x, 0.14, 0);
      pb.box('equip', 0.06, 0.46, 0.06, x - e * 0.2, 0.34, 0);
      pb.box('equipDim', 0.36, 0.06, 0.06, x - e * 0.2, 0.56, 0);
    }
    pb.build();
    for (var r = -1; r <= 1; r += 2) {
      var rider = tinyMesh('sit', 0.98);
      rider.position.set(r * 1.74, -0.13, 0);
      rider.rotation.y = r < 0 ? PI / 2 : -PI / 2;
      pivot.add(rider);
    }
    g.add(pivot);
    return { group: g, pivot: pivot };
  }

  function buildClimbingDome() {
    var g = new THREE.Group();
    var b = new Batch(g);
    var R = 1.72;
    b.torus('equip', R, 0.045, 0, 0.05, 0, PI / 2, 0, 0, TAU, 44);
    for (var i = 0; i < 4; i++) {
      b.torus('equip', R, 0.045, 0, 0.05, 0, 0, i * PI / 4, 0, PI, 26);
    }
    b.torus('equip', 1.62, 0.04, 0, 0.62, 0, PI / 2, 0, 0, TAU, 40);
    b.torus('equip', 1.26, 0.04, 0, 1.22, 0, PI / 2, 0, 0, TAU, 36);
    b.torus('equip', 0.72, 0.04, 0, 1.62, 0, PI / 2, 0, 0, TAU, 30);
    b.sphere('equipDim', 0.12, 0, 1.8, 0);
    /* little ladder arch on one face */
    b.box('equip', 0.07, 1.2, 0.07, -0.42, 0.6, -1.62, 0.3, 0, 0);
    b.box('equip', 0.07, 1.2, 0.07, 0.42, 0.6, -1.62, 0.3, 0, 0);
    for (var r = 0; r < 4; r++) b.box('equipDim', 0.84, 0.055, 0.055, 0, 0.28 + r * 0.26, -1.62 + r * 0.075);
    b.build();
    var kid = tinyMesh('reach', 0.98);
    kid.position.set(0.45, 0.2, 0.25);
    kid.rotation.y = 0.4;
    g.add(kid);
    return g;
  }

  function buildSandbox() {
    var g = new THREE.Group();
    var b = new Batch(g);
    b.torus('equip', 1.74, 0.15, 0, 0.14, 0, PI / 2, 0, 0, TAU, 52);
    b.cyl('equipDim', 1.68, 1.68, 0.1, 0, 0.09, 0, 0, 0, 0, 44);
    /* sandcastle */
    b.cyl('equip', 0.26, 0.31, 0.36, -0.22, 0.31, -0.12, 0, 0, 0, 9);
    b.cone('equip', 0.27, 0.24, -0.22, 0.61, -0.12, 0, 0, 0, 9);
    b.cyl('equip', 0.16, 0.2, 0.24, 0.22, 0.25, 0.16, 0, 0, 0, 8);
    b.cone('equip', 0.17, 0.17, 0.22, 0.46, 0.16, 0, 0, 0, 8);
    b.box('equipDim', 0.5, 0.06, 0.08, -0.3, 0.47, -0.12);
    /* tipped bucket + spade */
    b.cyl('equipDim', 0.18, 0.22, 0.28, 0.98, 0.27, 0.58, 0.15, 0, 0.25, 10);
    b.box('equipDim', 0.055, 0.055, 0.68, -0.98, 0.17, 0.5, 0.12, 0.55, 0);
    b.box('equipDim', 0.16, 0.03, 0.24, -0.8, 0.1, 0.32, 0.12, 0.55, 0);
    b.build();
    var kid = tinyMesh('sit', 0.72);
    kid.position.set(-0.55, 0.13, 0.55);
    kid.rotation.y = -2.2;
    g.add(kid);
    return g;
  }

  function buildBalloons() {
    var g = new THREE.Group();
    var lineMat = getMat('equip');
    var defs = [[-0.55, 4.0, -0.25, 0.36, 0.46], [0.2, 4.75, 0.2, 0.4, 0.52], [0.75, 3.7, -0.35, 0.33, 0.42]];
    var lb = new Batch(g);
    lb.box('equipDim', 0.07, 0.6, 0.07, 0, 0.3, 0);
    lb.build();
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      var bm = new THREE.Mesh(unitSphere(), getMat('equip'));
      bm.position.set(d[0], d[1], d[2]);
      bm.scale.set(d[3], d[4], d[3]);
      g.add(bm);
      var geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(d[0], d[1] - d[4], d[2]),
        new THREE.Vector3(0, 0.55, 0)
      ]);
      g.add(new THREE.Line(geo, lineMat));
    }
    return g;
  }

  function buildKite() {
    var g = new THREE.Group();
    var s = new THREE.Shape();
    s.moveTo(0, 1.15); s.lineTo(0.72, 0.15); s.lineTo(0, -1.15); s.lineTo(-0.72, 0.15); s.closePath();
    var kiteMesh = new THREE.Mesh(new THREE.ShapeGeometry(s), getMat('equip'));
    g.add(kiteMesh);
    var b = new Batch(g);
    b.box('equipDim', 0.055, 2.2, 0.055, 0, 0, 0.02);
    b.box('equipDim', 1.4, 0.055, 0.055, 0, 0.15, 0.02);
    var tail = [[0.2, -1.5], [-0.15, -2.0], [0.22, -2.5], [-0.1, -3.0]];
    for (var i = 0; i < tail.length; i++) {
      b.box('equipDim', 0.32, 0.32, 0.03, tail[i][0], tail[i][1], 0.02, 0, 0, PI / 4);
    }
    b.build();
    return g;
  }

  /* ── gate: pointed arch, void mouth, watching eye, halo, spires ── */
  function buildGate() {
    gateGroup = new THREE.Group();
    gateGroup.position.set(GATE_POS.x, GATE_POS.y, GATE_POS.z);
    scene.add(gateGroup);

    var frame = new Batch(gateGroup);
    var outer = archExtrudeGeo(5.0, 7.9, 13.1, 2.95, 6.4, 10.3, 1.5);
    frame.geom('gate', outer, 0, 0, 0);
    frame.box('gate', 1.45, 0.85, 2.5, -4.55, 0.42, 0);
    frame.box('gate', 1.45, 0.85, 2.5, 4.55, 0.42, 0);
    /* gothic pinnacles on the shoulders */
    for (var s = -1; s <= 1; s += 2) {
      frame.box('gate', 0.7, 3.1, 0.7, s * 5.15, 9.1, 0);
      frame.cone('gate', 0.56, 2.1, s * 5.15, 11.7, 0, 0, PI / 4, 0, 4);
      /* flanking towers plunging into the abyss */
      frame.box('gate', 1.6, 27, 2.0, s * 7.9, 1.2, -0.8);
      frame.box('gate', 2.1, 0.8, 2.5, s * 7.9, 14.9, -0.8);
      frame.cone('gate', 1.25, 5.0, s * 7.9, 17.8, -0.8, 0, PI / 4, 0, 4);
      frame.sphere('treadCore', 0.17, s * 7.9, 20.4, -0.8);
    }
    frame.box('gate', 6.2, 0.34, 0.5, 0, 0.2, 0.76);
    frame.box('gate', 0.85, 0.55, 0.95, 0, 13.3, 0);
    frame.cone('gate', 0.44, 1.7, 0, 14.4, 0, 0, PI / 4, 0, 4);
    frame.build();

    /* void mouth behind the arch opening */
    var mouth = new THREE.Mesh(archHoleGeo(2.95, 6.4, 10.3), getMat('voidMouth'));
    mouth.position.set(0, 0, 0.36);
    gateGroup.add(mouth);

    /* the eye */
    eyeGroup = new THREE.Group();
    eyeGroup.position.set(EYE_LOCAL.x, EYE_LOCAL.y, EYE_LOCAL.z);
    gateGroup.add(eyeGroup);
    eyeLook = new THREE.Group();
    eyeGroup.add(eyeLook);
    var eb = new Batch(eyeLook);
    eb.geom('eyeCore', lensGeo(2.25, 1.02), 0, 0, 0.06);
    eb.geom('ringCore', new THREE.CircleGeometry(0.82, 28), 0, 0, 0.075, 0, 0, 0, 1, 1, 1);
    eb.geom('pupil', new THREE.CircleGeometry(1, 24), 0, 0, 0.09, 0, 0, 0, 0.32, 0.6, 1);
    eb.build();
    /* additive bloom around the eye */
    var eyeHalo = addGlowSprite('haloSoft', 0, EYE_LOCAL.y, EYE_LOCAL.z + 0.2, 16, 11);
    gateGroup.add(eyeHalo);

    /* rotating sunburst of rays peeking out from behind the arch */
    gateHalo = new THREE.Group();
    gateHalo.position.set(0, EYE_LOCAL.y, -0.62);
    gateGroup.add(gateHalo);
    var hb = new Batch(gateHalo);
    for (var i = 0; i < 20; i++) {
      var a = i * TAU / 20;
      var len = (i % 2 === 0) ? 1.25 : 0.65;
      var r0 = 6.35;
      hb.box('gate', 0.09, len, 0.09, Math.cos(a) * (r0 + len / 2), Math.sin(a) * (r0 + len / 2), 0, 0, 0, a - PI / 2);
      hb.box('halo', 0.22, len, 0.04, Math.cos(a) * (r0 + len / 2), Math.sin(a) * (r0 + len / 2), 0.02, 0, 0, a - PI / 2);
    }
    hb.build();
    return gateGroup;
  }

  /* ── moons and the signature threshold ring ─────────────────────── */
  function buildSkylineAndSign() {
    var moonMat = getMat('moon'), ringMat = getMat('moonRing');
    var m1 = new THREE.Mesh(new THREE.CircleGeometry(8.6, 48), moonMat);
    m1.position.set(-25, 27, -66);
    m1.rotation.z = 0.12;
    scene.add(m1);
    var r1 = new THREE.Mesh(torusGeo(11.4, 0.2, 90, TAU), ringMat);
    r1.position.set(-25, 27, -66.3);
    r1.rotation.set(0.32, 0.2, 0.42);
    scene.add(r1);
    var m2 = new THREE.Mesh(new THREE.CircleGeometry(5.2, 40), moonMat);
    m2.position.set(23, 37, -82);
    scene.add(m2);
    var r2 = new THREE.Mesh(torusGeo(7.2, 0.16, 80, TAU), ringMat);
    r2.position.set(23, 37, -82.3);
    r2.rotation.set(-0.4, -0.25, 0.2);
    scene.add(r2);

    /* threshold ring + horizontal thread + axis + halo */
    var sign = new THREE.Group();
    scene.add(sign);
    var rb = new Batch(sign);
    rb.torus('ringCore', RING.r, 0.065, RING.x, RING.y, RING.z, 0, 0, 0, TAU, 132);
    rb.torus('ringDim', RING.r + 1.05, 0.022, RING.x, RING.y, RING.z, 0, 0, 0, TAU, 132);
    rb.torus('halo', RING.r, 0.26, RING.x, RING.y, RING.z, 0, 0, 0, TAU, 96);
    rb.box('ringCore', 190, 0.07, 0.07, 0, RING.y, RING.z);
    rb.box('halo', 190, 0.32, 0.02, 0, RING.y, RING.z + 0.02);
    /* vertical axis of light through the stair mouth */
    rb.box('ringDim', 0.04, 23, 0.04, 0, RING.y + 11.5, RING.z);
    rb.box('halo', 0.16, 23, 0.02, 0, RING.y + 11.5, RING.z + 0.02);
    /* centre node diamond */
    rb.box('ringCore', 0.28, 0.28, 0.05, 0, RING.y, RING.z + 0.05, 0, 0, PI / 4);
    rb.build();
  }

  /* ── playground assembly + soft pool of light ──────────────────── */
  function buildPlayground() {
    var set = buildSwingSet();
    set.group.position.set(-7.9, 0, 1.6);
    set.group.rotation.y = 0.28;
    scene.add(set.group);
    swings = set.swings;

    var slide = buildSlide();
    slide.position.set(-6.6, 0, -4.6);
    slide.rotation.y = 1.35;
    scene.add(slide);

    roundabout = buildRoundabout();
    roundabout.position.set(5.6, 0, 2.0);
    scene.add(roundabout);

    var saw = buildSeesaw();
    saw.group.position.set(-3.6, 0, 2.8);
    saw.group.rotation.y = -0.5;
    scene.add(saw.group);
    seesawPivot = saw.pivot;

    var dome = buildClimbingDome();
    dome.position.set(5.15, 0, -3.75);
    scene.add(dome);

    var box = buildSandbox();
    box.position.set(1.0, 0, 2.2);
    scene.add(box);

    balloons = buildBalloons();
    balloons.position.set(2.55, 0.0, 3.5);
    scene.add(balloons);

    kite = buildKite();
    kite.position.set(-4.7, 8.6, 0.9);
    scene.add(kite);
    var anchor = new THREE.Vector3(-10.06, 3.12, 0.98);
    var tetherGeo = new THREE.BufferGeometry().setFromPoints([anchor, new THREE.Vector3(-4.7, 8.6, 0.9)]);
    kiteTether = new THREE.Line(tetherGeo, getMat('equipDim'));
    kiteTether.frustumCulled = false;
    scene.add(kiteTether);

    /* ball by the sandbox */
    var ball = new THREE.Mesh(unitSphere(), getMat('equip'));
    ball.position.set(2.75, 0.24, 3.05);
    ball.scale.setScalar(0.24);
    scene.add(ball);

    /* pool of light (childhood): ground glow + hovering bloom */
    poolMat = makeGlowMat('poolGlow', false);
    var pool = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), poolMat);
    pool.rotation.x = -PI / 2;
    pool.position.set(0, 0.07, 1.4);
    pool.scale.set(29, 29, 1);
    pool.renderOrder = 1;
    scene.add(pool);
    scene.add(addGlowSprite('haloSoft', 0, 3.6, 0.8, 22, 15));
  }

  /* ── dust, ash, embers and mist glows ──────────────────────────── */
  function makePointsMaterial(color, size, opacity, additive) {
    return new THREE.PointsMaterial({
      color: color, size: size, map: dotTex, transparent: true, opacity: opacity,
      depthWrite: false, sizeAttenuation: true, fog: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      alphaTest: 0.01
    });
  }

  function buildParticles() {
    var low = lowPowerClass;
    dotTex = makeDotTex();

    function system(count, box, speed, sway, matLight, matDark, tag) {
      var pos = new Float32Array(count * 3);
      var vel = new Float32Array(count * 3);
      var ph = new Float32Array(count);
      for (var i = 0; i < count; i++) {
        pos[i * 3] = rr(box[0], box[1]);
        pos[i * 3 + 1] = rr(box[2], box[3]);
        pos[i * 3 + 2] = rr(box[4], box[5]);
        vel[i * 3] = rr(-sway, sway);
        vel[i * 3 + 1] = rr(speed * 0.4, speed * 1.6);
        vel[i * 3 + 2] = rr(-sway * 0.6, sway * 0.6);
        ph[i] = rr(0, TAU);
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      var lightPts = new THREE.Points(geo, matLight);
      var darkPts = new THREE.Points(geo, matDark);
      lightPts.frustumCulled = darkPts.frustumCulled = false;
      scene.add(lightPts); scene.add(darkPts);
      var sys = { geo: geo, pos: pos, vel: vel, ph: ph, count: count, box: box, light: lightPts, dark: darkPts, tag: tag };
      ashSystems.push(sys);
      return sys;
    }

    var dustN = low ? 190 : 520;
    system(dustN, [-34, 34, -4, 28, -36, 22], 0.28, 0.22,
      makePointsMaterial(0x57534c, 0.15, 0.44, false),
      makePointsMaterial(0xd2e2f7, 0.17, 0.6, true), 'dust');

    var embN = low ? 14 : 34;
    system(embN, [-11, 11, 0.4, 30, -32, 10], 0.55, 0.3,
      makePointsMaterial(0x6d6a66, 0.36, 0.3, false),
      makePointsMaterial(0xb2d8ff, 0.46, 0.8, true), 'ember');

    /* a handful of crimson embers drifting near the gate (dark only) */
    var cN = low ? 6 : 16;
    var cGeo = new THREE.BufferGeometry();
    var cPos = new Float32Array(cN * 3), cPh = new Float32Array(cN);
    for (var i = 0; i < cN; i++) {
      cPos[i * 3] = rr(-6, 6);
      cPos[i * 3 + 1] = rr(17, 29);
      cPos[i * 3 + 2] = rr(-30, -25);
      cPh[i] = rr(0, TAU);
    }
    cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
    var crimson = new THREE.Points(cGeo, makePointsMaterial(0xd41a35, 0.42, 0.85, true));
    crimson.frustumCulled = false;
    crimson.visible = false;
    scene.add(crimson);
    ashSystems.push({ geo: cGeo, pos: cPos, ph: cPh, count: cN, crimson: true, base: cPos.slice(0), light: null, dark: crimson });

    /* soft mist / light blooms */
    scene.add(addGlowSprite('haloSoft', 0, 24.2, -27.3, 26, 24));  // gate mist
    scene.add(addGlowSprite('haloSoft', -26, 11, -58, 46, 26));    // horizon bloom (left)
    scene.add(addGlowSprite('haloSoft', 25, 13, -62, 44, 24));     // horizon bloom (right)
    scene.add(addGlowSprite('haloSoft', -7, -2, 11, 26, 13));      // low fog near camera
    scene.add(addGlowSprite('haloSoft', 8, -4, -18, 30, 15));      // mist under the stair
  }

  /* ── the endless line of walkers ───────────────────────────────── */
  function buildCrowd() {
    var bodyAdult = makeBodyTexture('adult');
    var bodyChild = makeBodyTexture('child');
    var bodyElder = makeBodyTexture('elder');
    var legTex = makeLegTexture();
    var armTex = makeArmTexture();

    var bodyGeo = new THREE.PlaneGeometry(1, 1); bodyGeo.translate(0, 0.5, 0);   // spans y 0..1
    var limbGeo = new THREE.PlaneGeometry(1, 1); limbGeo.translate(0, -0.5, 0);  // spans y -1..0
    var shadowGeo = new THREE.PlaneGeometry(1, 1); shadowGeo.rotateX(-PI / 2);

    var bodyMats = {
      adult: makeCutoutMat(bodyAdult),
      child: makeCutoutMat(bodyChild),
      elder: makeCutoutMat(bodyElder)
    };
    var legMat = makeCutoutMat(legTex);
    var armMat = makeCutoutMat(armTex);
    shadowTex = makeShadowTex();
    var shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex, color: 0x000000, transparent: true, opacity: 0.2,
      depthWrite: false, fog: false, blending: THREE.NormalBlending
    });
    registerMat(shadowMat, MAT_DEFS.shadow);

    var low = lowPowerClass;
    /* fog swallows the far bridge, so a slightly shorter line still reads
       as endless while cutting instanced work by ~25% */
    var walkerN = low ? 40 : 48;
    var standers = [
      /* x, z, type, height, lean */
      [-2.0, 4.65, 'adult', 1.74, 0.05],
      [-0.7, 4.35, 'child', 1.08, 0.0],
      [8.9, 5.25, 'elder', 1.58, 0.2],
      [-8.0, 3.35, 'adult', 1.68, -0.1],
      [-7.1, 3.95, 'child', 1.02, 0.02],
      [-3.2, 1.15, 'adult', 1.78, 0.04]
    ];
    var all = [], byType = { adult: [], child: [], elder: [] };
    var i, r;
    for (i = 0; i < walkerN; i++) {
      r = rng();
      var type = r < 0.56 ? 'adult' : (r < 0.78 ? 'child' : 'elder');
      var f = { stand: false, type: type };
      if (type === 'adult') { f.H = rr(1.58, 1.88); f.lean = rr(0.03, 0.09); f.legAmp = rr(0.34, 0.48); f.stride = rr(3.9, 4.5); }
      else if (type === 'child') { f.H = rr(0.94, 1.26); f.lean = rr(0.02, 0.07); f.legAmp = rr(0.38, 0.52); f.stride = rr(4.6, 5.4); }
      else { f.H = rr(1.46, 1.68); f.lean = rr(0.24, 0.4); f.legAmp = rr(0.18, 0.28); f.stride = rr(3.5, 4.1); }
      f.bulk = rr(0.88, 1.14);
      f.lane = rr(-0.62, 0.62);
      /* evenly spaced so nobody overtakes; wrapping closes the loop */
      f.s = (((i + rr(-0.24, 0.24)) / walkerN) * S_TOTAL + S_TOTAL) % S_TOTAL;
      f.phase0 = rr(0, TAU);
      all.push(f);
    }
    for (i = 0; i < standers.length; i++) {
      var sd = standers[i];
      all.push({
        stand: true, type: sd[2], H: sd[3], lean: sd[4], legAmp: 0.03,
        stride: 0, bulk: 1.0, lane: 0, x: sd[0], z: sd[1], y: 0,
        phase0: rr(0, TAU), s: 0
      });
    }
    for (i = 0; i < all.length; i++) {
      all[i].idx = i;
      byType[all[i].type].push(all[i]);
    }
    for (var t in byType) {
      for (i = 0; i < byType[t].length; i++) byType[t][i].slot = i;
    }

    var bodyMeshes = {}, bodyList = [];
    ['adult', 'child', 'elder'].forEach(function (t) {
      var n = byType[t].length;
      var m = new THREE.InstancedMesh(bodyGeo, bodyMats[t], n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = n; m.frustumCulled = false;
      bodyMeshes[t] = m;
      bodyList.push(m);
      scene.add(m);
    });
    /* two instances per figure: [left, right] limbs */
    var legMesh = new THREE.InstancedMesh(limbGeo, legMat, all.length * 2);
    legMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); legMesh.count = all.length * 2; legMesh.frustumCulled = false;
    scene.add(legMesh);
    var armMesh = new THREE.InstancedMesh(limbGeo, armMat, all.length * 2);
    armMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); armMesh.count = all.length * 2; armMesh.frustumCulled = false;
    scene.add(armMesh);
    var shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, all.length);
    shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); shadowMesh.count = all.length; shadowMesh.frustumCulled = false;
    shadowMesh.renderOrder = 1;
    scene.add(shadowMesh);

    FIG = {
      all: all, bodyMeshes: bodyMeshes, bodyList: bodyList, legMesh: legMesh, armMesh: armMesh, shadowMesh: shadowMesh,
      speed: 1.22, sample: { x: 0, y: 0, z: 0, nx: 0, nz: 0 }, dirty: true
    };
    ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
    tmpLocal = new THREE.Matrix4();
    tmpOut = new THREE.Matrix4();
    tmpShadow = new THREE.Matrix4();
    tmpV = new THREE.Vector3();
    tmpS = new THREE.Vector3();
    tmpShadow = new THREE.Matrix4();
  }

  /* Takes cos/sin of the limb angle instead of the angle itself: the
     crowd reuses one pair per mirrored limb, which removes 6 trig calls
     per figure per frame. */
  function applyLocalRC(mesh, idx, root, px, py, pz, c, s, sx, sy) {
    tmpLocal.set(
      c * sx, -s * sy, 0, px,
      s * sx, c * sy, 0, py,
      0, 0, 1, pz,
      0, 0, 0, 1
    );
    tmpOut.multiplyMatrices(root, tmpLocal);
    mesh.setMatrixAt(idx, tmpOut);
  }

  var rootMat = null;
  function updateFigures(t, dt) {
    if (!FIG) return;
    var all = FIG.all, bodyMeshes = FIG.bodyMeshes, legMesh = FIG.legMesh, armMesh = FIG.armMesh, shadowMesh = FIG.shadowMesh;
    if (!rootMat) rootMat = new THREE.Matrix4();
    var camX = camera.position.x, camY = camera.position.y, camZ = camera.position.z;
    /* Frustum test against the camera's world matrix, refreshed here so it
       matches the frame about to be drawn. The margins absorb figure size
       and the camera roll, so nothing on-screen is ever culled. */
    camera.updateMatrixWorld();
    var ce = camera.matrixWorld.elements;
    var tanV = Math.tan(camera.fov * PI / 360), tanH = tanV * camera.aspect;
    FIG.dirty = false;
    var sm = FIG.sample;
    for (var i = 0; i < all.length; i++) {
      var f = all[i];
      var px, py, pz, phase, climbing = false, onStairs = false;
      if (f.stand) {
        px = f.x; py = f.y; pz = f.z; phase = f.phase0 + t * 0.55;
      } else {
        f.s += FIG.speed * dt;
        if (f.s >= S_TOTAL) f.s -= S_TOTAL;
        var s = f.s;
        if (s < S_WALK) {
          sampleWalk(s, sm);
          px = sm.x + sm.nx * f.lane;
          py = sm.y;
          pz = sm.z + sm.nz * f.lane;
          phase = f.phase0 + s * f.stride;
        } else if (s < S_STAIR) {
          var u = (s - S_WALK) / STAIR_LEN;
          px = f.lane;
          py = 0.30 + u * STAIR.rampRise;
          pz = STAIR.baseZ - u * STAIR.rampRun;
          phase = f.phase0 + s * f.stride * 1.18;
          climbing = true; onStairs = true;
        } else {
          var u2 = (s - S_STAIR) / LAND_LEN;
          px = f.lane * 0.7;
          py = STAIR.topY;
          pz = -25.43 - u2 * 2.0;
          phase = f.phase0 + s * f.stride * 0.9;
          climbing = true; onStairs = true;
        }
      }
      var sc = 1;
      if (!f.stand) {
        /* fade in out of the far fog, dissolve into the gate mouth */
        sc = smooth(0, 2.8, f.s) * smooth(0, 2.1, S_TOTAL - f.s);
      }
      /* Fully dissolved, or behind / outside the view frustum: nothing is
         drawn, so the per-figure matrix math is skipped. An instance keeps
         its last matrix, hence the zeros are written once on the way out. */
      var hidden = sc <= 0.004;
      if (!hidden) {
        var ddx = px - camX, ddy = py - camY, ddz = pz - camZ;
        var depth = -(ddx * ce[8] + ddy * ce[9] + ddz * ce[10]);
        if (depth < 0.6) {
          hidden = true;
        } else {
          var viewX = ddx * ce[0] + ddy * ce[1] + ddz * ce[2];
          var viewY = ddx * ce[4] + ddy * ce[5] + ddz * ce[6];
          var hLim = depth * tanH + 2.2, vLim = depth * tanV + 2.2;
          if (viewX > hLim || -viewX > hLim || viewY > vLim || -viewY > vLim) hidden = true;
        }
      }
      if (hidden) {
        if (!f.hidden) {
          f.hidden = true;
          FIG.dirty = true;
          bodyMeshes[f.type].setMatrixAt(f.slot, ZERO_M);
          legMesh.setMatrixAt(f.idx * 2, ZERO_M);
          legMesh.setMatrixAt(f.idx * 2 + 1, ZERO_M);
          armMesh.setMatrixAt(f.idx * 2, ZERO_M);
          armMesh.setMatrixAt(f.idx * 2 + 1, ZERO_M);
          shadowMesh.setMatrixAt(f.idx, ZERO_M);
        }
        continue;
      }
      f.hidden = false;
      FIG.dirty = true;
      var bodyMesh = bodyMeshes[f.type];
      var H = f.H * sc;
      var yaw = Math.atan2(camX - px, camZ - pz);
      var cy = Math.cos(yaw), sy = Math.sin(yaw);
      var amp = f.legAmp * (climbing ? 0.72 : 1);
      var sinP = Math.sin(phase);
      var swing = sinP * amp;
      var bob;
      if (f.stand) bob = 0;
      else if (climbing) bob = 0.05 * Math.abs(sinP);
      else bob = 0.018 * Math.abs(Math.cos(phase));
      rootMat.set(
        cy * H, 0, sy * H, px,
        0, H, 0, py + bob * H,
        -sy * H, 0, cy * H, pz,
        0, 0, 0, 1
      );
      var bulk = f.bulk;
      var hip = 0.47;
      var leanA = f.lean + (f.stand ? Math.sin(phase) * 0.015 : 0.032 * Math.sin(phase * 2)) + (climbing ? 0.11 : 0);
      var bw = f.type === 'child' ? 0.5 : (f.type === 'elder' ? 0.55 : 0.46);
      var sL = Math.sin(leanA), cL = Math.cos(leanA);
      applyLocalRC(bodyMesh, f.slot, rootMat, 0.19 * sL, hip - 0.19 * cL, 0, cL, sL, bw * bulk, 0.78);

      var armSwing = swing * 0.78;
      var cSw = Math.cos(swing), sSw = Math.sin(swing);
      applyLocalRC(legMesh, f.idx * 2, rootMat, -0.05 * bulk, hip, 0, cSw, sSw, 0.17 * bulk, 0.50);
      applyLocalRC(legMesh, f.idx * 2 + 1, rootMat, 0.05 * bulk, hip, 0, cSw, -sSw, 0.17 * bulk, 0.50);
      var armA = 0.08 + armSwing;
      var cArm = Math.cos(armA), sArm = Math.sin(armA);
      applyLocalRC(armMesh, f.idx * 2, rootMat, -0.155 * bulk, 0.84, 0, cArm, -sArm, 0.105 * bulk, 0.50);
      applyLocalRC(armMesh, f.idx * 2 + 1, rootMat, 0.155 * bulk, 0.84, 0, cArm, sArm, 0.105 * bulk, 0.50);
      if (onStairs) {
        shadowMesh.setMatrixAt(f.idx, ZERO_M);
      } else {
        tmpShadow.makeRotationY(yaw);
        tmpShadow.scale(tmpS.set(0.66 * H, 1, 0.34 * H));
        tmpShadow.setPosition(px, py + 0.035, pz);
        shadowMesh.setMatrixAt(f.idx, tmpShadow);
      }
    }
  }

  /* ══════════════════════════════════════════════════════════════
     BOOT / RENDERER / LIFECYCLE
     ══════════════════════════════════════════════════════════════ */

  /* Scene atmosphere (fog wash, cloth weave, grain, vignette). The
     page may ship its own .void-atmos markup (void-demo.html); if not,
     inject it right above the canvas so index.html gets the same
     grain / weave layer the 3D scene expects. */
  function ensureAtmos() {
    if (document.querySelector('.void-atmos')) return;
    var d = document.createElement('div');
    d.className = 'void-atmos';
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = '<div class="void-fog"></div><div class="void-weave"></div><div class="void-grain"></div><div class="void-vignette"></div>';
    var parent = document.body || document.documentElement;
    if (canvas && canvas.parentNode === parent) parent.insertBefore(d, canvas.nextSibling);
    else parent.appendChild(d);
  }

  function boot() {
    if (booted) return;
    booted = true;

    canvas = document.getElementById('roomCanvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'roomCanvas';
      canvas.setAttribute('aria-hidden', 'true');
      if (document.body) document.body.insertBefore(canvas, document.body.firstChild);
    }
    ensureAtmos();

    var root = document.documentElement;
    lowPowerClass = root.classList.contains('low-power') ||
      !!(navigator.connection && navigator.connection.saveData) ||
      (navigator.hardwareConcurrency || 8) <= 2 ||
      (navigator.deviceMemory || 8) <= 2;
    if (lowPowerClass) root.classList.add('low-power');

    if (!window.THREE) { fallback('THREE global missing'); return; }
    THREE = window.THREE;

    try { start(); }
    catch (err) { fallback(err); }
  }

  function fallback(err) {
    try {
      if (err && window.console && console.warn) console.warn('[AtlasVoid] scene unavailable:', err && err.message ? err.message : err);
      if (canvas) canvas.style.display = 'none';
      var rt = document.getElementById('roomToggle');
      if (rt) rt.style.display = 'none';
      document.body.classList.remove('has-room');
    } catch (e) {}
    settleReady({ webgl: false });
  }

  function settleReady(v) {
    if (readySettled) return;
    readySettled = true;
    if (resolveReady) resolveReady(v);
  }

  function start() {
    /* MSAA on the default framebuffer costs a full-screen resolve every
       frame and buys almost nothing once the buffer is already at native
       DPR (>=1.5x); keep it for 1x screens, drop it on retina and low power */
    var dprAtBoot = window.devicePixelRatio || 1;
    renderer = new THREE.WebGLRenderer({
      canvas: canvas, antialias: !lowPowerClass && dprAtBoot < 1.5, alpha: false,
      powerPreference: 'low-power', stencil: false, depth: true
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = false;

    glowTex = makeGlowTex();
    scene = new THREE.Scene();
    scene.background = new THREE.Color(THEMES.light.fog);
    scene.fog = new THREE.Fog(THEMES.light.fog, THEMES.light.fogNear, THEMES.light.fogFar);
    camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 520);

    buildSky();
    buildSea();

    var world = new Batch(scene);
    buildWorld(world);
    world.build();

    buildGate();
    buildPlayground();
    buildSkylineAndSign();
    buildParticles();
    buildCrowd();

    /* initial state from the DOM (the page or a previous edition may set it) */
    if (document.body.dataset.roomOff === '1') quality = 'off';
    else if (document.body.classList.contains('room-sharp')) quality = 'sharp';
    applyQualityState(false);
    bindEvents();

    resizeRenderer(true);
    applyTheme();
    renderOnce(staticTime);
    document.body.classList.add('has-room');
    settleReady({ webgl: true });

    if (shouldRun()) startLoop();
  }

  /* Pause the loop while #hero is scrolled away: #roomCanvas is fixed
     behind the whole page and everything below the hero is opaque, so the
     frames in between are never seen. A 22% root margin keeps the scene
     warm around the hero edge. No #hero (chess.html, void-demo.html) keeps
     the original always-running behaviour. */
  function bindHeroObserver() {
    var heroEl = document.getElementById('hero');
    if (!heroEl || !('IntersectionObserver' in window)) { heroInView = true; return; }
    /* first read is synchronous so a restored mid-page scroll does not
       start a loop the observer would immediately stop */
    var r = heroEl.getBoundingClientRect();
    var vh = window.innerHeight || 0;
    var pad = vh * HERO_MARGIN;
    heroInView = r.bottom > -pad && r.top < vh + pad;
    var pct = (HERO_MARGIN * 100) + '%';
    try {
      new IntersectionObserver(function (entries) {
        var last = entries[entries.length - 1];
        var vis = !!(last && last.isIntersecting);
        if (vis === heroInView) return;
        heroInView = vis;
        syncLoop();
      }, { rootMargin: pct + ' 0px ' + pct + ' 0px', threshold: 0 }).observe(heroEl);
    } catch (e) {
      /* never let the observer take the scene down with it */
      heroInView = true;
    }
  }

  function bindEvents() {
    bindHeroObserver();
    var tgl = document.getElementById('roomToggle');
    if (tgl && !tgl.__atlasVoidBound) {
      tgl.__atlasVoidBound = true;
      tgl.addEventListener('click', cycleRoom);
    }

    window.addEventListener('resize', queueResize, { passive: true });
    window.addEventListener('orientationchange', queueResize, { passive: true });
    window.addEventListener('load', measureScroll, { once: true });
    if ('ResizeObserver' in window) {
      try { new ResizeObserver(measureScroll).observe(document.body); } catch (e) {}
      /* the canvas' own box, not the viewport: a zoom or a container
         change resizes the drawing buffer to match what CSS paints */
      try { new ResizeObserver(queueResize).observe(canvas); } catch (e) {}
    }
    /* browser zoom and monitor swaps change devicePixelRatio without a
       resize event; the resolution media query does fire on the change */
    watchDpr();
    /* scroll is read in the passive handler, never inside the frame loop */
    window.addEventListener('scroll', readScroll, { passive: true });
    window.addEventListener('pagehide', function () { stopLoop(); });
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) syncLoop();
    });
    /* app.js, chess.js and void-demo.html all dispatch 'atlas-theme' when the
       theme flips; a second data-theme observer only re-ran applyTheme */
    window.addEventListener('atlas-theme', function (e) {
      var t = e && e.detail && e.detail.theme;
      applyTheme(t);
    });

    document.addEventListener('visibilitychange', onVisibility);
    onMedia(mqReduce, function () {
      reduced = !!(mqReduce && mqReduce.matches);
      if (reduced) { stopLoop(); renderOnce(staticTime); }
      else syncLoop();
    });
    window.addEventListener('pointermove', function (e) {
      cam.mxT = clamp((e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2, -1, 1);
      cam.myT = clamp((e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2, -1, 1);
    }, { passive: true });
    window.addEventListener('pointerleave', function () { cam.mxT = 0; cam.myT = 0; }, { passive: true });
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); ctxLost = true; stopLoop(); }, false);
    canvas.addEventListener('webglcontextrestored', function () {
      ctxLost = false;
      syncLoop();
    }, false);
  }

  function onVisibility() {
    if (!document.hidden) readScroll();
    syncLoop();
  }

  /* Coalesce resize / DPR / container changes into one buffer swap per
     frame; resizeRenderer itself is a no-op when nothing moved. */
  var resizeQueued = false;
  function queueResize() {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(function () {
      resizeQueued = false;
      if (resizeRenderer(false) && (reduced || !active)) renderOnce(staticTime);
    });
  }

  function watchDpr() {
    if (!window.matchMedia) return;
    if (mqDpr) {
      if (mqDpr.removeEventListener) mqDpr.removeEventListener('change', onDprChange);
      else if (mqDpr.removeListener) mqDpr.removeListener(onDprChange);
    }
    var dpr = Math.round((window.devicePixelRatio || 1) * 100) / 100;
    mqDpr = window.matchMedia('(resolution: ' + dpr + 'dppx)');
    onMedia(mqDpr, onDprChange);
  }
  function onDprChange() {
    watchDpr();
    queueResize();
  }

  function readScroll() {
    scrollTarget = maxScroll > 8 ? clamp((window.scrollY || 0) / maxScroll, 0, 1) : 0;
  }

  function measureScroll() {
    var doc = document.documentElement;
    maxScroll = Math.max(0, doc.scrollHeight - doc.clientHeight);
    readScroll();
  }

  /* Native device pixels (capped at 2x) — or the SHARP supersample — are
     the starting point; low power and the adaptive tier scale that down,
     and the pixel budget keeps an extreme window from allocating a buffer
     the GPU cannot fill in time. */
  function pixelRatioNow(w, h, mob) {
    var dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    var scale = resScale;
    if (lowPowerClass) scale *= 0.75;
    else if (sharp) scale *= 1.25;
    var pr = dpr * scale;
    var maxPx = lowPowerClass ? MAX_PIXELS_LOW : (mob ? MAX_PIXELS_MOB : MAX_PIXELS);
    var px = Math.max(1, w) * Math.max(1, h) * pr * pr;
    if (px > maxPx) pr *= Math.sqrt(maxPx / px);
    return clamp(pr, 0.5, DPR_CAP * 1.5);
  }

  /* The canvas is fixed behind the page, so its own layout box is the
     authoritative size (the viewport is only a fallback before layout).
     Returns true when the drawing buffer was actually reallocated:
     setPixelRatio/setSize are never called on a no-op resize. */
  function resizeRenderer(force) {
    if (!renderer) return false;
    var w = Math.max(1, canvas.clientWidth || window.innerWidth || 1);
    var h = Math.max(1, canvas.clientHeight || window.innerHeight || 1);
    var mob = mobView = (w < 760 || w / h < 0.82);
    var dpr = window.devicePixelRatio || 1;
    var pr = pixelRatioNow(w, h, mob);
    var fov = mob ? 54 : 50;
    if (!force && w === appliedW && h === appliedH && pr === appliedPR && dpr === appliedDPR) return false;
    var resized = w !== appliedW || h !== appliedH;
    appliedW = w; appliedH = h; appliedPR = pr; appliedDPR = dpr;
    if (camera.aspect !== w / h || camera.fov !== fov) {
      camera.aspect = w / h;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    renderer.setPixelRatio(pr);
    /* updateStyle=false: void-scene.css sizes the canvas (fixed, inset 0,
       100%), so the layout box and the buffer stay in step and the scene
       is never stretched */
    renderer.setSize(w, h, false);
    if (resized) measureScroll();
    return true;
  }

  /* Adaptive tier: sustained slow frames lower the resolution one step
     (never below RES_FLOOR, never raised again, so there is no blur /
     sharp shimmer). A late rAF tick plus our own draw cost over half the
     frame budget counts as slow, as does a tick gap that is late on its
     own — 90 consecutive slow frames is 3-4 s, long enough that a single
     GC pause or theme flip can never trigger it. */
  function noteFrameCost(costMs, interval) {
    drawCost += (costMs - drawCost) * 0.25;
    var slow = rafGap > 40 || (rafGap > 26 && drawCost > interval * 0.55);
    if (slow) slowStreak++; else slowStreak = slowStreak > 0 ? slowStreak - 2 : 0;
    if (slowStreak < 90 || resScale <= RES_FLOOR + 0.001) return;
    slowStreak = 0;
    resScale = Math.max(RES_FLOOR, resScale * 0.78);
    lastRaf = 0;
    resizeRenderer(false);      /* the next frame draws at the lower ratio */
  }

  function applyTheme(darkArg) {
    var dark = darkArg === undefined ? document.documentElement.dataset.theme === 'dark' : (darkArg === 'dark' || darkArg === true);
    currentDark = dark;
    var T = dark ? THEMES.dark : THEMES.light;
    if (!scene) return;
    scene.fog.color.setHex(T.fog);
    if (scene.background && scene.background.setHex) scene.background.setHex(T.fog);
    if (skyMat) {
      var u = skyMat.uniforms;
      u.uLow.value.setHex(T.skyLow); u.uMid.value.setHex(T.skyMid); u.uHigh.value.setHex(T.skyHigh);
      u.uAccent.value.setHex(T.accent); u.uAccentAmt.value = T.accentAmt;
      u.uGlow.value.setHex(T.glow); u.uGlowAmt.value = T.glowAmt;
      u.uNoise.value = T.noise;
    }
    if (seaMat) {
      var su = seaMat.uniforms;
      su.uSeaA.value.setHex(T.seaA); su.uSeaB.value.setHex(T.seaB);
      su.uSeaGlow.value.setHex(T.seaGlow); su.uAlpha.value = T.seaAlpha;
      su.uNoise.value = dark ? 0.06 : 0.035;
    }
    for (var i = 0; i < themeMats.length; i++) {
      var m = themeMats[i], d = m.userData.def;
      m.color.setHex(dark ? d.dark : d.light);
      var op;
      if (dark) op = d.darkOp !== undefined ? d.darkOp : (d.lightOp !== undefined ? d.lightOp : 1);
      else op = d.lightOp !== undefined ? d.lightOp : (d.darkOp !== undefined ? d.darkOp : 1);
      if (d.lightOp !== undefined || d.darkOp !== undefined) m.opacity = op;
    }
    for (i = 0; i < ashSystems.length; i++) {
      var s = ashSystems[i];
      if (s.crimson) { if (s.dark) s.dark.visible = dark; continue; }
      if (s.light) s.light.visible = !dark;
      if (s.dark) s.dark.visible = dark;
    }
    canvas.style.backgroundColor = T.canvasCss;
    if (reduced || !active) renderOnce(staticTime);
  }

  /* ── quality / room toggle ────────────────────────────────────── */
  function applyQualityState(resize) {
    sharp = quality === 'sharp';
    roomOff = quality === 'off';
    /* low power drops the second noise octave in the sky + sea shaders */
    if (skyMat) skyMat.uniforms.uDetail.value = lowPowerClass ? 0 : 1;
    if (seaMat) seaMat.uniforms.uDetail.value = lowPowerClass ? 0 : 1;
    document.body.classList.toggle('room-sharp', sharp);
    if (roomOff) document.body.dataset.roomOff = '1';
    else document.body.dataset.roomOff = '';
    var label = document.getElementById('roomToggleLabel');
    if (label) label.textContent = quality === 'off' ? 'FOG · OFF' : (quality === 'sharp' ? 'FOG · SHARP' : 'FOG · SOFT');
    if (resize) {
      resizeRenderer(false);
      if (roomOff) { stopLoop(); renderOnce(staticTime); }
      else if (reduced) { renderOnce(staticTime); }
      else syncLoop();
    }
  }
  function cycleRoom() {
    quality = quality === 'soft' ? 'sharp' : (quality === 'sharp' ? 'off' : 'soft');
    applyQualityState(true);
  }

  /* ── public API ───────────────────────────────────────────────── */
  function pause() {
    userPaused = true;
    stopLoop();
  }
  function resume() {
    userPaused = false;
    if (!booted || roomOff || !shouldRun()) return;
    startLoop();
  }
  function setQuality(q) {
    if (q === 'soft' || q === 'sharp' || q === 'off') {
      quality = q;
    } else if (q === 'low') {
      lowPowerClass = true;
      document.documentElement.classList.add('low-power');
      quality = 'soft';
    } else {
      return quality;
    }
    if (booted) applyQualityState(true);
    return quality;
  }
  var api = { pause: pause, resume: resume, setQuality: setQuality, ready: ready, __atlasVoid: true };
  window.AtlasVoid = api;

  /* ── animation loop ───────────────────────────────────────────── */
  /* single gate for every start/stop decision: reduced motion, FOG · OFF,
     hidden tab, public pause(), lost GL context and #hero out of view */
  function shouldRun() {
    return !!renderer && !reduced && quality !== 'off' && !document.hidden &&
      !userPaused && heroInView && !ctxLost;
  }
  function syncLoop() {
    if (shouldRun()) startLoop();
    else stopLoop();
  }
  function startLoop() {
    if (active || !renderer) return;
    active = true;
    lastDraw = 0;
    lastRaf = 0;
    lastNow = performance.now();
    rafId = requestAnimationFrame(frame);
  }
  function stopLoop() {
    active = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }
  function frame(now) {
    rafId = 0;
    if (!active) return;
    if (!shouldRun()) { stopLoop(); return; }
    rafId = requestAnimationFrame(frame);
    /* smoothed rAF tick gap: a tick that arrives late means the GPU or the
       compositor is behind, which is the cheap signal the adaptive tier
       needs (the capped draw rate alone cannot tell us) */
    if (lastRaf) rafGap += (Math.min(120, now - lastRaf) - rafGap) * 0.1;
    lastRaf = now;
    /* a DPR change (browser zoom, monitor swap) resizes the buffer once */
    if ((window.devicePixelRatio || 1) !== appliedDPR) resizeRenderer(false);
    /* soft tier is deliberately below 30fps: the scene is a fogged
       silhouette, so the drop is not visible and the GPU stays free for
       page scrolling and the CSS atmosphere layers */
    var interval = lowPowerClass ? 50 : (sharp ? 30 : 42);
    if (now - lastDraw < interval) return;
    var dt = Math.min(0.06, Math.max(0.001, (now - lastNow) / 1000));
    lastNow = now; lastDraw = now;
    elapsed += dt;
    var t0 = performance.now();
    update(elapsed, dt);
    renderer.render(scene, camera);
    noteFrameCost(performance.now() - t0, interval);
  }
  function renderOnce(t) {
    if (!renderer || !scene) return;
    update(t === undefined ? staticTime : t, 0);
    renderer.render(scene, camera);
  }

  function updateCamera(t, dt) {
    cam.mx += (cam.mxT - cam.mx) * Math.min(1, dt * 2.6);
    cam.my += (cam.myT - cam.my) * Math.min(1, dt * 2.6);
    cam.tScroll = scrollTarget;
    cam.scroll += (cam.tScroll - cam.scroll) * Math.min(1, dt === 0 ? 1 : dt * 2.2);

    var mob = mobView;
    var s = cam.scroll;
    var bx = mob ? 1.1 : 1.6;
    var by = (mob ? 8.8 : 5.6) + s * 5.6;
    var bz = (mob ? 40 : 23.5) - s * 7.6;
    var dx = Math.sin(t * 0.063) * (mob ? 1.1 : 1.9);
    var dy = Math.sin(t * 0.107 + 1.3) * (mob ? 0.3 : 0.42);
    var dz = Math.cos(t * 0.047) * (mob ? 0.8 : 1.25);
    camera.position.set(
      bx + dx + cam.mx * (mob ? 1.4 : 2.6),
      by + dy - cam.my * 1.1,
      bz + dz
    );
    var lx = cam.mx * 1.1 + Math.sin(t * 0.05 + 0.4) * 0.5;
    var ly = (mob ? 9.2 : 9.15) + s * 4.6 - cam.my * 0.55;
    camera.lookAt(lx, ly, mob ? -10 : -13);
    camera.rotation.z += Math.sin(t * 0.037) * 0.005 + cam.mx * 0.004;
  }

  function updateToys(t) {
    for (var i = 0; i < swings.length; i++) {
      var s = swings[i];
      s.obj.rotation.x = Math.sin(t * s.spd + s.off) * s.amp;
    }
    if (roundabout) roundabout.rotation.y = t * 0.22;
    if (seesawPivot) seesawPivot.rotation.z = Math.sin(t * 0.72) * 0.14;
    if (balloons) {
      balloons.position.y = Math.sin(t * 0.8) * 0.1;
      balloons.rotation.z = Math.sin(t * 0.55) * 0.035;
    }
    if (kite) {
      kite.position.y = 8.6 + Math.sin(t * 0.7) * 0.22;
      kite.position.x = -4.7 + Math.sin(t * 0.31) * 0.18;
      kite.rotation.z = 0.16 + Math.sin(t * 0.52) * 0.13;
      kite.rotation.y = 0.35 + Math.sin(t * 0.33) * 0.24;
      if (kiteTether) {
        /* the anchor vertex is written once at build time; the upper end is
           re-uploaded only when it actually moved (static / paused frames) */
        var a = kiteTether.geometry.attributes.position;
        var ax = kite.position.x, ay = kite.position.y - 0.4, az = kite.position.z;
        if (a.getX(1) !== ax || a.getY(1) !== ay || a.getZ(1) !== az) {
          a.setXYZ(1, ax, ay, az);
          a.needsUpdate = true;
        }
      }
    }
    if (gateHalo) gateHalo.rotation.z = t * 0.006;
    if (eyeGroup) {
      var c = t % 13;
      var blink = 1;
      if (c > 11.5 && c < 12.0) {
        var k = (c - 11.5) / 0.5;
        blink = 0.08 + 0.92 * Math.abs(Math.cos(k * PI));
      }
      eyeGroup.scale.y = blink;
      if (eyeLook) {
        eyeLook.position.x = Math.sin(t * 0.14) * 0.16;
        eyeLook.position.y = Math.sin(t * 0.09 + 1.0) * 0.07;
      }
    }
    if (poolMat) {
      var base = currentDark ? MAT_DEFS.poolGlow.darkOp : MAT_DEFS.poolGlow.lightOp;
      poolMat.opacity = base * (0.9 + 0.1 * Math.sin(t * 0.5));
    }
  }

  function updateParticles(t, dt) {
    /* Dust and embers drift on alternate frames, integrating the carried dt
       so their speed is unchanged; the sine-driven crimson embers are slow
       enough that every other frame is invisible. Static frames (dt === 0,
       reduced motion / paused) always take the full path. */
    var step = 0;
    if (dt > 0) {
      partCarry += dt;
      partFlip = !partFlip;
      if (!partFlip) return;
      step = partCarry;
      partCarry = 0;
    }
    for (var s = 0; s < ashSystems.length; s++) {
      var sys = ashSystems[s];
      if (sys.crimson) {
        if (!currentDark) continue;   /* hidden in the light theme */
        for (var k = 0; k < sys.count; k++) {
          var cp = sys.pos, b = sys.base;
          cp[k * 3] = b[k * 3] + Math.sin(t * 0.22 + sys.ph[k]) * 1.4;
          cp[k * 3 + 1] = b[k * 3 + 1] + Math.sin(t * 0.3 + sys.ph[k] * 1.7) * 0.9;
          cp[k * 3 + 2] = b[k * 3 + 2] + Math.cos(t * 0.19 + sys.ph[k]) * 1.0;
        }
        sys.geo.attributes.position.needsUpdate = true;
        continue;
      }
      var pos = sys.pos, vel = sys.vel, box = sys.box, n = sys.count;
      if (step > 0) {
        for (var i = 0; i < n; i++) {
          var ix = i * 3;
          pos[ix] += vel[ix] * step;
          pos[ix + 1] += vel[ix + 1] * step;
          pos[ix + 2] += vel[ix + 2] * step;
          if (pos[ix + 1] > box[3]) { pos[ix + 1] = box[2]; }
          if (pos[ix] > box[1]) pos[ix] = box[0]; else if (pos[ix] < box[0]) pos[ix] = box[1];
          if (pos[ix + 2] > box[5]) pos[ix + 2] = box[4]; else if (pos[ix + 2] < box[4]) pos[ix + 2] = box[5];
        }
        sys.geo.attributes.position.needsUpdate = true;
      }
    }
  }

  function update(t, dt) {
    updateCamera(t, dt);
    updateFigures(t, dt);
    updateToys(t);
    updateParticles(t, dt);
    if (scene.fog) {
      var T = currentDark ? THEMES.dark : THEMES.light;
      scene.fog.near = T.fogNear + Math.sin(t * 0.12) * 0.5;
      scene.fog.far = T.fogFar + Math.sin(t * 0.07) * 2.8;
    }
    if (skyMat) skyMat.uniforms.uTime.value = t;
    if (seaMat) seaMat.uniforms.uTime.value = t;
    if (FIG && FIG.dirty) {
      for (var k = 0; k < FIG.bodyList.length; k++) FIG.bodyList[k].instanceMatrix.needsUpdate = true;
      FIG.legMesh.instanceMatrix.needsUpdate = true;
      FIG.armMesh.instanceMatrix.needsUpdate = true;
      FIG.shadowMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /* ── schedule boot ────────────────────────────────────────────── */
  function whenDomReady(fn) {
    if (document.readyState === 'complete') fn();
    else document.addEventListener('DOMContentLoaded', fn, { once: true });
  }
  whenDomReady(function () {
    if (!('requestAnimationFrame' in window)) { setTimeout(boot, 0); return; }
    /* let the first frame (hero copy + CSS layers) paint before the WebGL
       build blocks the main thread */
    requestAnimationFrame(function () { setTimeout(boot, 0); });
  });
})();
