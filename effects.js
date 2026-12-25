/* ══════════════════════════════════════════════════════════════════
   ATLAS — DOPAMINE EFFECTS
   Self-bootstrapping, zero-dependency, file:// + static-server safe.
   Ink cursor + tendril trail, click ripples/particles/reward words,
   3D tilt + glare, magnetic controls, reveal stagger, Sequence rail,
   progress fallback, section fog wipes, tarot whisper toasts,
   animated number counters, page-transition curtain, hero flourish,
   focus glow and smooth anchors.

   Public API: window.AtlasEffects = { showTarot(key), refresh() }
   ══════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  if (window.__atlasEffects) return;

  var doc = document;
  var root = doc.documentElement;
  var TAU = Math.PI * 2;

  /* ── helpers ──────────────────────────────────────────────────── */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function onMedia(mq, fn) {
    if (!mq) return;
    if (mq.addEventListener) mq.addEventListener('change', fn);
    else if (mq.addListener) mq.addListener(fn);
  }
  function setRootClass(name, on) {
    if (root.classList.contains(name) === !!on) return;
    root.classList.toggle(name, !!on);
  }
  function isEditable(el) {
    return !!(el && el.closest && el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
  }
  /* matches inside scope, plus scope itself when it matches */
  function queryAll(scope, sel) {
    var base = scope || doc;
    var out = [];
    if (base.nodeType === 1 && base.matches && base.matches(sel)) out.push(base);
    var found = base.querySelectorAll ? base.querySelectorAll(sel) : [];
    for (var i = 0; i < found.length; i++) out.push(found[i]);
    return out;
  }

  /* Inject effects.css when the page only loaded effects.js. */
  function ensureCss() {
    /* already present standalone, or already bundled into a site stylesheet */
    if (doc.querySelector('link[data-atlas-effects-css], link[href*="effects.css"], link[href*="site.min.css"], link[href*="chess.min.css"]')) return;
    var src = '';
    try {
      if (doc.currentScript && doc.currentScript.src) src = doc.currentScript.src;
      else {
        var s = doc.querySelector('script[src*="effects.js"]');
        if (s) src = s.src;
      }
    } catch (e) {}
    if (!src) return;
    var link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('effects.css', src).href;
    link.setAttribute('data-atlas-effects-css', '');
    (doc.head || root).appendChild(link);
  }
  ensureCss();

  var reducedQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var fineQuery = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;

  var SEQUENCE_STAGES = [
    'Mortal', 'Spectator', 'Seer', 'Clown', 'Magician', 'Faceless',
    'Marionettist', 'Bizarro Sorcerer', 'Scholar of Yore',
    'Attendant of Mysteries', 'The Fool'
  ];

  var TAROT_DECK = [
    { key: 'the-fool', num: '0', name: 'The Fool', sigil: '✦', aph: 'Begin before the path agrees to exist; it will catch up.' },
    { key: 'the-magician', num: 'I', name: 'The Magician', sigil: '✧', aph: 'Attention is the first act of creation.' },
    { key: 'the-hanged-man', num: 'XII', name: 'The Hanged Man', sigil: '⊥', aph: 'Sit still long enough and the knot unties itself.' },
    { key: 'death', num: 'XIII', name: 'Death', sigil: '◈', aph: 'Every ending is a door with no latch.' },
    { key: 'the-star', num: 'XVII', name: 'The Star', sigil: '★', aph: 'Hope is a small light that refuses instruction.' },
    { key: 'the-moon', num: 'XVIII', name: 'The Moon', sigil: '☾', aph: 'Some shadows point the way. The others only watch.' },
    { key: 'wheel-of-fortune', num: 'X', name: 'Wheel of Fortune', sigil: '◎', aph: 'The wheel remembers nobody. Turn anyway.' },
    { key: 'the-hermit', num: 'IX', name: 'The Hermit', sigil: '⌂', aph: 'Carry your own lantern; the fog asks no questions.' },
    { key: 'the-tower', num: 'XVI', name: 'The Tower', sigil: '▲', aph: 'When the roof falls, look up: the sky was always there.' },
    { key: 'judgement', num: 'XX', name: 'Judgement', sigil: '✺', aph: 'Rise. You heard it before anyone called.' }
  ];

  var REWARDS = ['✦', 'Insight', '✧', 'Fog wisp', '✦', 'Sequence +1'];
  var TILT_SEL = [
    '.proj-card', '.stat', '.tarot-card', '.video-card', '.card',
    '.proj', '.vid', '[data-tilt]', '.teaser'
  ].join(',');
  var MAGNET_SEL = [
    '.chip', 'button', '.nav-pill a', '.tarot-card',
    '.site-nav a', '.btn', '.pg', '.seq-item'
  ].join(',');
  var INTERACTIVE_SEL = [
    'a', 'button', '.chip', '.tarot-card', '.proj', '.vid', '.card',
    '.pg', '.seq-item', '.btn', '[role="button"]'
  ].join(',');
  var COUNTER_SEL = [
    '#s-repos', '#s-commits', '#s-stars', '#s-followers',
    '#m-repos', '#m-stars', '#m-followers',
    '#m-repos-2', '#m-stars-2', '#m-followers-2',
    '[data-count]'
  ].join(',');
  /* only these additions can introduce cards, reveals, counters or magnets */
  var RELEVANT_ADDED = 'section, .reveal, .proj, .proj-card, .card, .video-card, .tarot-card, '
    + '.seq-item, .stat, .marquee, [data-count], button, a, .ch-panel, .ch-board-area, .ch-tabpane, .ch-status';

  /* ── state ────────────────────────────────────────────────────── */
  var state = {
    booted: false,
    reduced: false, lowPower: false, rich: false, fine: false,
    canvas: null, ctx: null, w: 1, h: 1, dpr: 1,
    ink: '#0a0a0a', panel: '#efefef', bg: '#cfcfcf',
    pointer: { x: -9999, y: -9999, active: false },
    cur: { x: 0, y: 0, tx: 0, ty: 0, visible: false, lastMove: 0, ltx: 0, lty: 0 },
    trail: [],
    particles: [], ripples: [],
    raf: 0, running: false, lastFrame: 0, dirty: true, fxDrawn: false, fxPrev: null,
    trailOnly: false,
    scrollDirty: true, ratio: 0, lastRatioSent: -1, lastProgressRatio: -1, progressIdle: false,
    activeStage: -1, pageIdle: false, magnetsDirty: true,
    tiltDirty: false, tiltTarget: null,
    heroRectPending: false, magnetRectPending: false,
    hasPbar: false, scrollIdle: false, maxScroll: 1,
    lastMilestone: -1, milestonesFired: [false, false, false, false], lastToastAt: 0, toastTimer: 0,
    tarotPick: 0, tarotOrder: [],
    rewardIdx: 0, lastRewardAt: 0,
    transitionBusy: false,
    progressEl: null, railEl: null, railStages: [], railFill: null,
    tarotEl: null, tarotNodes: null, curtainEl: null, fogEl: null,
    heroEl: null, heroName: null, heroScanEl: null, heroScanTimer: 0, heroScanHide: 0,
    heroScanArmed: false, heroScanObserver: null,
    heroRect: null, heroRectDirty: true, heroVisible: true,
    spot: { x: 0, y: 0, tx: 0, ty: 0, active: false, was: false },
    tiltEl: null, tiltGlare: null, tiltRect: null,
    magnetItems: [], magnetStates: typeof WeakMap === 'function' ? new WeakMap() : null,
    counterMap: null, counterAnims: [], counterObserver: null,
    lastFogAt: 0
  };

  /* ── flags ────────────────────────────────────────────────────── */
  function readFlags() {
    state.reduced = !!(reducedQuery && reducedQuery.matches);
    state.lowPower = root.classList.contains('low-power') ||
      !!(navigator.connection && navigator.connection.saveData);
    state.rich = !state.reduced && !state.lowPower;
    state.fine = !!(fineQuery && fineQuery.matches);
  }

  function applyModeClasses() {
    setRootClass('dopa-effects', true);
    setRootClass('dopa-rich', state.rich);
    if (!(state.rich && state.fine)) {
      setRootClass('dopa-cursor', false);
      state.cur.visible = false;
      state.trail.length = 0;
    }
    if (!state.rich) {
      state.particles.length = 0;
      state.ripples.length = 0;
      clearMagnets();
      resetTilt();
      if (state.heroEl) state.heroEl.classList.remove('dopa-spot-on');
    } else if (!state.fine) {
      clearMagnets();
      resetTilt();
      if (state.heroEl) state.heroEl.classList.remove('dopa-spot-on');
    }
    /* the overlay canvas is display:none outside rich mode, so only allocate
       (or re-allocate at the new DPR) when it can actually be painted into */
    if (state.canvas) resizeCanvas();
  }

  function readColors() {
    try {
      var cs = getComputedStyle(root);
      var ink = (cs.getPropertyValue('--ink') || '').trim();
      var panel = (cs.getPropertyValue('--panel') || '').trim();
      var bg = (cs.getPropertyValue('--bg') || '').trim();
      var dark = root.dataset.theme === 'dark';
      state.ink = ink || (dark ? '#f2f2f2' : '#0a0a0a');
      state.panel = panel || (dark ? '#111111' : '#efefef');
      state.bg = bg || (dark ? '#070707' : '#cfcfcf');
    } catch (e) {}
  }

  /* ── loop ─────────────────────────────────────────────────────── */
  function wake() {
    state.dirty = true;
    if (!state.running && !document.hidden) {
      state.running = true;
      state.lastFrame = 0;
      state.raf = requestAnimationFrame(loop);
    }
  }

  function loop(now) {
    state.raf = 0;
    if (!state.running || document.hidden) { state.running = false; return; }
    var fps = state.lowPower ? 24 : (state.fine && state.rich ? 60 : 40);
    /* a lone ink trail reads fine at ~30fps; ripples, particles, counters,
       magnets and the hero spotlight keep the full rate */
    if (!state.lowPower && state.trailOnly) fps = 30;
    var interval = 1000 / fps;
    if (state.lastFrame && now - state.lastFrame < interval - 1) {
      state.raf = requestAnimationFrame(loop);
      return;
    }
    if (!state.lastFrame) state.lastFrame = now - 16.8;
    var dt = Math.min((now - state.lastFrame) / 1000, 0.08);
    state.lastFrame = now;
    var active = step(now, dt);
    if (active) {
      state.raf = requestAnimationFrame(loop);
    } else {
      state.running = false;
      state.lastFrame = 0;
    }
  }

  function step(now, dt) {
    var need = state.dirty;
    state.dirty = false;

    /* pointer work is batched to the frame: one rect read pass and one tilt
       pass per animation frame, however many pointermove events arrived.
       Reads run before any style write below so a frame never forces layout
       in the middle of its own writes. */
    if (state.rich && state.fine) {
      if (state.heroRectDirty && state.heroRectPending) {
        state.heroRectPending = false;
        refreshHeroRect();
      }
      if (state.magnetsDirty && state.magnetRectPending) {
        state.magnetRectPending = false;
        refreshMagnetRects();
        state.magnetsDirty = false;
      }
    }
    if (state.tiltDirty) {
      state.tiltDirty = false;
      updateTilt();
    }

    if (state.scrollDirty) {
      state.scrollDirty = false;
      processScroll(now);
    }

    var countersActive = updateCounters(now);
    var fxActive = false, magActive = false, spotActive = false;

    if (state.rich) {
      fxActive = updateFx(now, dt);
      if (state.fine) magActive = updateMagnets(dt);
      spotActive = updateSpot(dt);
      if (state.ctx && (state.fxDrawn || state.particles.length || state.ripples.length || state.trail.length)) drawFx(now);
    }
    /* trail-only frames are the only ones the loop is allowed to slow down */
    state.trailOnly = !!(state.rich && state.fine && !state.lowPower && fxActive &&
      !state.particles.length && !state.ripples.length &&
      !countersActive && !magActive && !spotActive);
    return need || countersActive || fxActive || magActive || spotActive;
  }

  function resizeCanvas() {
    state.w = Math.max(1, window.innerWidth || root.clientWidth || 1);
    state.h = Math.max(1, window.innerHeight || root.clientHeight || 1);
    /* resizing the backing store clears it: the dirty-rect memory is stale */
    state.fxPrev = null;
    state.fxDrawn = false;
    /* outside rich mode the canvas is display:none: skip allocating a
       viewport-sized backing store nobody paints into */
    if (!state.canvas || !state.rich) { state.dpr = 1; return; }
    /* crisp ink on hi-dpi screens: backing store = CSS size × min(dpr, 2) */
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    var bw = Math.round(state.w * state.dpr);
    var bh = Math.round(state.h * state.dpr);
    /* assigning width/height reallocates and clears: only write real changes */
    if (state.canvas.width !== bw) state.canvas.width = bw;
    if (state.canvas.height !== bh) state.canvas.height = bh;
  }

  /* ── DOM creation ─────────────────────────────────────────────── */
  function el(tag, className, id) {
    var n = doc.createElement(tag);
    if (className) n.className = className;
    if (id) n.id = id;
    n.setAttribute('aria-hidden', 'true');
    return n;
  }

  function createProgress() {
    if (state.progressEl || state.hasPbar) return;
    var p = el('div', 'dopa-progress');
    p.setAttribute('role', 'presentation');
    doc.body.appendChild(p);
    state.progressEl = p;
  }

  /* #pbar is looked up on boot and on DOM mutations, never per scroll frame */
  function refreshPbar() {
    state.hasPbar = !!doc.getElementById('pbar');
    if (state.hasPbar) {
      if (state.progressEl) { state.progressEl.remove(); state.progressEl = null; }
    } else if (!state.progressEl) {
      createProgress();
    }
  }

  /* did a mutation add or remove the page's own #pbar? */
  function touchesPbar(nodes) {
    if (!nodes) return false;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType !== 1) continue;
      if (n.id === 'pbar' || (n.querySelector && n.querySelector('#pbar'))) return true;
    }
    return false;
  }

  function createRail() {
    var rail = el('div', 'dopa-rail', 'dopaRail');
    rail.innerHTML = '<span class="dopa-rail-title">SEQUENCE</span>' +
      '<span class="dopa-rail-fill" aria-hidden="true"></span>' +
      '<ol class="dopa-rail-list">' +
      SEQUENCE_STAGES.map(function (name, i) {
        return '<li class="dopa-rail-stage" data-stage="' + i + '">' +
          '<span class="dopa-rail-name">' + name + '</span>' +
          '<span class="dopa-rail-dot" aria-hidden="true"></span>' +
        '</li>';
      }).join('') +
      '</ol>';
    doc.body.appendChild(rail);
    state.railEl = rail;
    state.railFill = rail.querySelector('.dopa-rail-fill');
    state.railStages = Array.prototype.slice.call(rail.querySelectorAll('.dopa-rail-stage'));
  }

  function createTarot() {
    var t = el('div', 'dopa-tarot', 'dopaTarot');
    t.removeAttribute('aria-hidden');
    t.setAttribute('role', 'status');
    t.setAttribute('aria-live', 'polite');
    t.setAttribute('aria-atomic', 'true');
    t.innerHTML =
      '<div class="dopa-tarot-inner">' +
        '<div class="dopa-tarot-face dopa-tarot-front">' +
          '<span class="dopa-tarot-num">0</span>' +
          '<span class="dopa-tarot-name">The Fool</span>' +
          '<span class="dopa-tarot-aph">Begin before the path agrees to exist; it will catch up.</span>' +
        '</div>' +
        '<div class="dopa-tarot-face dopa-tarot-back" aria-hidden="true">' +
          '<span class="dopa-tarot-sigil">✦</span>' +
          '<span class="dopa-tarot-backtext">THE TAROT CLUB</span>' +
        '</div>' +
      '</div>';
    doc.body.appendChild(t);
    state.tarotEl = t;
    state.tarotNodes = {
      num: t.querySelector('.dopa-tarot-num'),
      name: t.querySelector('.dopa-tarot-name'),
      aph: t.querySelector('.dopa-tarot-aph'),
      sigil: t.querySelector('.dopa-tarot-sigil')
    };
  }

  function createCurtain() {
    var c = el('div', 'dopa-curtain', 'dopaCurtain');
    doc.body.appendChild(c);
    state.curtainEl = c;
  }

  function createFogWipe() {
    var f = el('div', 'dopa-fog-wipe');
    doc.body.appendChild(f);
    state.fogEl = f;
  }

  function createHeroFlourish() {
    state.heroEl = doc.querySelector('#hero, .hero');
    state.heroName = doc.querySelector('.hero-name');
    if (state.heroEl && !state.heroEl.querySelector(':scope > .dopa-hero-spot')) {
      var spot = el('div', 'dopa-hero-spot');
      state.heroEl.insertBefore(spot, state.heroEl.firstChild);
    }
    if (state.heroName && !state.heroName.querySelector('.dopa-hero-scan')) {
      var scan = el('span', 'dopa-hero-scan');
      state.heroName.appendChild(scan);
      state.heroScanEl = scan;
    }
  }

  function enhanceMarquee(scope) {
    var slots = queryAll(scope, '.marquee');
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      if (slot.querySelector('.dopa-marquee')) continue;
      if (slot.textContent.trim()) continue;
      var words = ['Above the gray fog', 'The line goes on', 'Praise the Fool', 'Sequence +1', 'The fog does not lift', 'Keep walking', 'Insight', 'Attend the mysteries'];
      var group = words.map(function (w) { return '<span>' + w + '</span>'; }).join('<span aria-hidden="true">◆</span>');
      var wrap = doc.createElement('div');
      wrap.className = 'dopa-marquee';
      wrap.setAttribute('aria-hidden', 'true');
      wrap.innerHTML = '<div class="dopa-marquee-track"><span class="dopa-marquee-group">' + group + '</span><span class="dopa-marquee-group" aria-hidden="true">' + group + '</span></div>';
      slot.appendChild(wrap);
      watchMarquee(wrap);
    }
  }

  /* the infinite marquee is the last forever-running animation: pause it
     whenever its slot leaves the viewport */
  var marqueeObserver = null;
  function watchMarquee(wrap) {
    if (!('IntersectionObserver' in window)) return;
    var track = wrap.querySelector('.dopa-marquee-track');
    if (!track) return;
    if (!marqueeObserver) {
      marqueeObserver = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          entries[i].target.classList.toggle('is-paused', !entries[i].isIntersecting);
        }
      }, { rootMargin: '60px' });
    }
    try { marqueeObserver.observe(track); } catch (e) {}
  }

  function ensureFxDom() {
    var canvas = doc.getElementById('dopaFxCanvas');
    if (!canvas) {
      canvas = el('canvas', null, 'dopaFxCanvas');
      doc.body.appendChild(canvas);
    }
    state.canvas = canvas;
    try { state.ctx = canvas.getContext('2d'); } catch (e) { state.ctx = null; }

    refreshPbar();
    createRail();
    createTarot();
    createCurtain();
    createFogWipe();
    createHeroFlourish();
    enhanceMarquee(doc);
    resizeCanvas();
  }

  /* ── reveal stagger (pairs with app.js, idempotent) ───────────── */
  var revealObserver = null;
  /* 'pending' until we know whether app.js is driving .reveal itself */
  var revealOwner = 'pending';
  var pendingReveal = [];

  function appOwnsReveal() {
    return !!(window.__atlasReveal || root.classList.contains('reveal-armed'));
  }

  function observeRevealNode(node) {
    if (revealOwner === 'effects') {
      if (node.classList.contains('in')) return;
      try { revealObserver.observe(node); } catch (e) {}
    } else if (revealOwner === 'none') {
      node.classList.add('in');
    } else if (revealOwner === 'pending') {
      pendingReveal.push(node);
    }
    /* revealOwner === 'app': app.js arms html.reveal-armed and observes .reveal
       itself, so observing the same nodes here would only double the work */
  }

  function decideRevealOwner() {
    if (revealOwner !== 'pending') return;
    if (appOwnsReveal()) {
      revealOwner = 'app';
    } else if ('IntersectionObserver' in window) {
      revealOwner = 'effects';
      revealObserver = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var en = entries[i];
          if (!en.isIntersecting) continue;
          en.target.classList.add('in');
          try { revealObserver.unobserve(en.target); } catch (e) {}
        }
      }, { threshold: 0.07, rootMargin: '0px 0px -5% 0px' });
    } else {
      revealOwner = 'none';
    }
    var queued = pendingReveal;
    pendingReveal = [];
    for (var i = 0; i < queued.length; i++) observeRevealNode(queued[i]);
  }

  function initReveal() {
    /* app.js boots after this file (same DOMContentLoaded / defer batch), so
       decide ownership on the next task, once html.reveal-armed may exist */
    setTimeout(decideRevealOwner, 0);
    assignStagger(doc);
  }

  function assignStagger(scope) {
    var els = queryAll(scope, '.reveal');
    for (var i = 0; i < els.length; i++) {
      var node = els[i];
      if (node.dataset.dopaStagger === '1') continue;
      node.dataset.dopaStagger = '1';
      if (!node.style.transitionDelay && !node.style.getPropertyValue('--rd')) {
        var idx = 0;
        var parent = node.parentElement;
        if (parent) {
          var sibs = parent.children;
          for (var j = 0; j < sibs.length; j++) {
            if (sibs[j] === node) break;
            if (sibs[j].classList && sibs[j].classList.contains('reveal')) idx++;
          }
        }
        var delay = (Math.min(idx, 6) * 55) + 'ms';
        node.style.setProperty('--rd', delay);
        node.style.setProperty('--dopa-reveal-delay', delay);
      }
      if (state.reduced) node.classList.add('in');
      else observeRevealNode(node);
    }
  }

  /* ── number counters ─────────────────────────────────────────── */
  function parseCount(raw) {
    if (!raw) return null;
    var m = /^([^\d-]*?)(-?[\d,]+(?:\.\d+)?)(.*)$/.exec(raw);
    if (!m) return null;
    var num = Number(m[2].replace(/,/g, ''));
    if (!isFinite(num)) return null;
    var dec = (m[2].split('.')[1] || '').length;
    return { raw: raw, prefix: m[1] || '', suffix: m[3] || '', num: num, decimals: dec, grouped: /,/.test(m[2]) };
  }

  function formatCount(p, value) {
    var v = p.decimals ? Number(value.toFixed(p.decimals)) : Math.round(value);
    var s;
    if (p.grouped || Math.abs(v) >= 1000) {
      s = v.toLocaleString('en-US', { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals });
    } else {
      s = p.decimals ? v.toFixed(p.decimals) : String(v);
    }
    return p.prefix + s + p.suffix;
  }

  function initCounters(scope) {
    if (!state.counterMap) state.counterMap = new WeakMap();
    if (!state.counterObserver && window.MutationObserver) {
      try {
        /* one observer for every counter instead of one per counter */
        state.counterObserver = new MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var t = mutations[i].target;
            if (t && t.nodeType === 3) t = t.parentElement;
            if (!t) continue;
            var st = state.counterMap.get(t);
            if (st) onCounterText(t, st);
          }
        });
      } catch (e) { state.counterObserver = null; }
    }
    var els = queryAll(scope, COUNTER_SEL);
    for (var i = 0; i < els.length; i++) {
      var node = els[i];
      if (node.dataset.dopaCountBound === '1') continue;
      node.dataset.dopaCountBound = '1';
      var st = { lastNum: null, selfText: '', selfAt: 0, anim: null };
      state.counterMap.set(node, st);
      if (state.counterObserver) {
        try { state.counterObserver.observe(node, { characterData: true, childList: true, subtree: true }); } catch (e) {}
      }
    }
  }

  function onCounterText(node, st) {
    var raw = (node.textContent || '').trim();
    if (st.selfText && raw === st.selfText && performance.now() - st.selfAt < 300) return;
    var parsed = parseCount(raw);
    if (!parsed) {
      if (st.anim) {
        st.anim.cancelled = true;
        st.anim = null;
      }
      st.lastNum = null;
      return;
    }
    if (state.reduced || state.lowPower) {
      /* keep the exact final value untouched */
      if (st.anim) { st.anim.cancelled = true; st.anim = null; }
      st.lastNum = parsed.num;
      return;
    }
    st.anim = {
      el: node, st: st, parsed: parsed,
      from: st.lastNum == null ? 0 : st.lastNum,
      to: parsed.num,
      start: performance.now(),
      dur: 760,
      cancelled: false
    };
    if (state.counterAnims.indexOf(st.anim) === -1) state.counterAnims.push(st.anim);
    wake();
  }

  function updateCounters(now) {
    if (!state.counterAnims.length) return false;
    for (var i = state.counterAnims.length - 1; i >= 0; i--) {
      var a = state.counterAnims[i];
      if (a.cancelled) { state.counterAnims.splice(i, 1); continue; }
      var t = clamp((now - a.start) / a.dur, 0, 1);
      var eased = 1 - Math.pow(1 - t, 3);
      var val = a.from + (a.to - a.from) * eased;
      if (t >= 1) {
        state.counterAnims.splice(i, 1);
        a.st.anim = null;
        a.st.lastNum = a.to;
        a.st.selfText = a.parsed.raw;
        a.st.selfAt = performance.now();
        if (a.el.textContent !== a.parsed.raw) a.el.textContent = a.parsed.raw;
      } else {
        var txt = formatCount(a.parsed, val);
        a.st.lastNum = val;
        a.st.selfText = txt;
        a.st.selfAt = performance.now();
        if (a.el.textContent !== txt) a.el.textContent = txt;
      }
    }
    return state.counterAnims.length > 0;
  }

  /* ── scroll: progress, rail, milestones ──────────────────────── */
  function createRailStageClasses(idx) {
    for (var i = 0; i < state.railStages.length; i++) {
      var li = state.railStages[i];
      li.classList.toggle('is-passed', i < idx);
      li.classList.toggle('is-active', i === idx);
    }
  }

  /* scrollHeight / innerHeight force layout, so they are read on boot, load,
     resize, DOM growth and mutations — never on a scroll frame */
  function refreshScrollMetrics() {
    var viewport = window.innerHeight || root.clientHeight || 0;
    var docH = root.scrollHeight;
    state.scrollIdle = docH <= viewport + 12;
    state.maxScroll = Math.max(1, docH - viewport);
  }

  function processScroll(now) {
    var y = window.scrollY || window.pageYOffset || 0;
    var max = state.maxScroll;
    var idle = state.scrollIdle;
    var ratio = idle ? 0 : clamp(y / max, 0, 1);
    state.ratio = ratio;

    /* progress fallback: only when the page has no #pbar (cached) */
    if (state.hasPbar) {
      if (state.progressEl) { state.progressEl.remove(); state.progressEl = null; }
    } else {
      if (!state.progressEl) createProgress();
      if (state.progressEl) {
        if (ratio !== state.lastProgressRatio) {
          state.lastProgressRatio = ratio;
          state.progressEl.style.setProperty('--dopa-progress', ratio.toFixed(4));
        }
        if (idle !== state.progressIdle) {
          state.progressIdle = idle;
          state.progressEl.classList.toggle('is-idle', idle);
        }
      }
    }

    if (state.railEl) {
      state.railEl.classList.toggle('is-idle', idle);
      if (ratio !== state.lastRatioSent) {
        state.lastRatioSent = ratio;
        if (state.railFill) state.railFill.style.transform = 'scaleY(' + ratio.toFixed(4) + ')';
      }
      var idx = idle ? 0 : Math.min(SEQUENCE_STAGES.length - 1, Math.floor(ratio * SEQUENCE_STAGES.length));
      if (idx !== state.activeStage) {
        state.activeStage = idx;
        createRailStageClasses(idx);
      }
    }

    /* tarot whispers at scroll milestones */
    var marks = [0.2, 0.44, 0.7, 0.93];
    if (!idle && !state.reduced) {
      for (var m = marks.length - 1; m >= 0; m--) {
        if (ratio >= marks[m] && !state.milestonesFired[m]) {
          for (var k = 0; k <= m; k++) state.milestonesFired[k] = true;
          if (now - state.lastToastAt > 1800 && !state.transitionBusy) {
            showTarot(nextTarot(), { origin: 'scroll' });
          }
          break;
        }
      }
    }

    /* scrolling invalidates the cached hero + magnet rects; they are re-read
       on the next pointer move instead of on every scroll frame, so a scroll
       never forces layout here */
    state.heroRectDirty = true;
    state.magnetsDirty = true;
    if (state.spot.active) {
      state.spot.active = false;
      state.spot.was = false;
      if (state.heroEl) state.heroEl.classList.remove('dopa-spot-on');
    }
    if (state.tiltEl) resetTilt();
  }

  /* ── hero spotlight + scan pulse ─────────────────────────────── */
  function refreshHeroRect() {
    if (!state.heroEl) return;
    state.heroRect = state.heroEl.getBoundingClientRect();
    state.heroRectDirty = false;
  }

  function updateSpot(dt) {
    var s = state.spot;
    if (state.heroRectDirty || !state.fine || !state.heroEl || !state.heroRect) return false;
    var p = state.pointer;
    var r = state.heroRect;
    var inside = !!(p.active && r.width > 1 && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom);
    if (inside) {
      s.tx = p.x - r.left;
      s.ty = p.y - r.top;
      if (!s.was) { s.x = s.tx; s.y = s.ty; }
    }
    if (inside !== s.active) {
      s.active = inside;
      state.heroEl.classList.toggle('dopa-spot-on', inside);
    }
    s.was = inside;
    if (!inside) return false;
    var k = Math.min(1, dt * 9);
    var nx = s.x + (s.tx - s.x) * k;
    var ny = s.y + (s.ty - s.y) * k;
    var moving = Math.abs(nx - s.x) > 0.15 || Math.abs(ny - s.y) > 0.15;
    s.x = nx; s.y = ny;
    state.heroEl.style.setProperty('--dopa-spot-x', nx.toFixed(1) + 'px');
    state.heroEl.style.setProperty('--dopa-spot-y', ny.toFixed(1) + 'px');
    return moving;
  }

  function heroScanPulse() {
    if (state.reduced || state.lowPower) { stopHeroScan(); return; }
    if (document.hidden || !state.heroVisible) return;
    var hn = state.heroName;
    if (!hn) return;
    hn.classList.remove('dopa-scanning');
    /* restart the one-shot animation on the next frame instead of reading
       offsetWidth, which forces a synchronous layout */
    requestAnimationFrame(function () {
      if (!state.reduced && !state.lowPower && !document.hidden && state.heroVisible) {
        hn.classList.add('dopa-scanning');
      }
    });
    if (state.heroScanHide) clearTimeout(state.heroScanHide);
    state.heroScanHide = setTimeout(function () {
      state.heroScanHide = 0;
      hn.classList.remove('dopa-scanning');
    }, 780);
  }

  function stopHeroScan() {
    if (state.heroScanTimer) { clearInterval(state.heroScanTimer); state.heroScanTimer = 0; }
    if (state.heroScanHide) { clearTimeout(state.heroScanHide); state.heroScanHide = 0; }
    if (state.heroName) state.heroName.classList.remove('dopa-scanning');
  }

  /* the scan interval only exists while the hero is on screen and the tab visible */
  function syncHeroScanTimer() {
    if (!state.heroName) return;
    var wanted = !state.reduced && !state.lowPower && !document.hidden && state.heroVisible;
    if (wanted) {
      if (!state.heroScanTimer) state.heroScanTimer = setInterval(heroScanPulse, 7200);
      if (!state.heroScanArmed) {
        state.heroScanArmed = true;
        setTimeout(heroScanPulse, 1400);
      }
    } else {
      stopHeroScan();
    }
  }

  function initHeroScan() {
    if (!state.heroName) return;
    stopHeroScan();
    if (!state.reduced && !state.lowPower && 'IntersectionObserver' in window &&
      state.heroEl && !state.heroScanObserver) {
      try {
        /* one observer for the lifetime of the page: the scan timer pauses
           whenever the hero leaves the viewport */
        state.heroScanObserver = new IntersectionObserver(function (entries) {
          state.heroVisible = !!entries[0].isIntersecting;
          syncHeroScanTimer();
        }, { rootMargin: '80px' });
        state.heroScanObserver.observe(state.heroEl);
      } catch (e) { state.heroScanObserver = null; }
    }
    syncHeroScanTimer();
  }

  /* ── tilt + glare ────────────────────────────────────────────── */
  function ensureGlare(card) {
    /* getComputedStyle forces a style recalc: resolve the host class once */
    if (card.dataset.dopaHost !== '1') {
      if (getComputedStyle(card).position === 'static') card.classList.add('dopa-tilt-host');
      card.dataset.dopaHost = '1';
    }
    card.classList.add('dopa-tiltable');
    var glare = card.querySelector(':scope > .dopa-glare');
    if (!glare) {
      glare = doc.createElement('span');
      glare.className = 'dopa-glare';
      glare.setAttribute('aria-hidden', 'true');
      card.appendChild(glare);
    }
    return glare;
  }

  function resetTilt() {
    state.tiltTarget = null;
    var card = state.tiltEl;
    if (!card) return;
    card.classList.remove('dopa-tilting');
    card.style.transform = '';
    state.tiltEl = null;
    state.tiltGlare = null;
    state.tiltRect = null;
  }

  function updateTilt() {
    if (!state.rich || !state.fine || state.reduced) return;
    var target = state.tiltTarget;
    var card = target && target.closest ? target.closest(TILT_SEL) : null;
    if (card && card.classList.contains('reveal') && !card.classList.contains('in')) card = null;
    if (card === state.tiltEl) {
      if (!card) return;
    } else {
      if (state.tiltEl && state.tiltEl !== card) resetTilt();
      if (!card) return;
      state.tiltEl = card;
      state.tiltGlare = ensureGlare(card);
      state.tiltRect = null;
      card.classList.add('dopa-tilting');
    }
    if (!card) return;
    /* read the rect once per hover instead of on every pointermove */
    var r = state.tiltRect || (state.tiltRect = card.getBoundingClientRect());
    if (r.width < 2 || r.height < 2) return;
    var px = clamp((state.pointer.x - r.left) / r.width, 0, 1);
    var py = clamp((state.pointer.y - r.top) / r.height, 0, 1);
    var max = card.matches('.tarot-card, .stat') ? 4.4 : 6.6;
    var rx = (-(py - 0.5) * max).toFixed(2);
    var ry = ((px - 0.5) * max).toFixed(2);
    card.style.setProperty('--dopa-mx', (px * 100).toFixed(1) + '%');
    card.style.setProperty('--dopa-my', (py * 100).toFixed(1) + '%');
    card.style.transform = 'perspective(900px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg) translate3d(0, -3px, 0)';
  }

  /* ── magnetic pull ───────────────────────────────────────────── */
  function refreshMagnets() {
    /* magnets are hover-only: skip the query + rect reads entirely on touch
       and under reduced-motion / low-power */
    if (!state.rich || !state.fine) {
      state.magnetItems = [];
      state.magnetsDirty = false;
      return;
    }
    var nodes = doc.querySelectorAll(MAGNET_SEL);
    var items = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n || n.disabled) continue;
      if (n.closest && n.closest('.dopa-tarot, .bird-perch, #birdSoundToggle')) continue;
      items.push({ el: n, st: magnetState(n), live: true, rect: { left: 0, top: 0, width: 0, height: 0 } });
    }
    state.magnetItems = items;
    refreshMagnetRects();
    state.magnetsDirty = false;
  }

  function refreshMagnetRects() {
    var items = state.magnetItems;
    if (!items.length) return;
    var vw = window.innerWidth || root.clientWidth || 0;
    var vh = window.innerHeight || root.clientHeight || 0;
    var pad = 48;
    for (var i = 0; i < items.length; i++) {
      var n = items[i].el;
      var r = n.getBoundingClientRect();
      items[i].rect = { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
      /* an element outside the viewport can never be inside magnet reach, so
         the per-frame spring loop skips it completely */
      items[i].live = r.width > 1 && r.height > 1 &&
        r.bottom > -pad && r.top < vh + pad && r.right > -pad && r.left < vw + pad;
    }
  }

  function magnetState(el) {
    if (!state.magnetStates) return null;
    var st = state.magnetStates.get(el);
    if (!st) { st = { x: 0, y: 0, set: false, css: '' }; state.magnetStates.set(el, st); }
    return st;
  }

  function clearMagnets() {
    var items = state.magnetItems;
    for (var i = 0; i < items.length; i++) {
      var el = items[i].el;
      if (el.style.translate) el.style.translate = '';
      el.classList.remove('dopa-magnet-active');
      var st = magnetState(el);
      if (st) { st.x = 0; st.y = 0; st.set = false; st.css = ''; }
    }
  }

  function updateMagnets(dt) {
    if (!state.rich || !state.fine || state.reduced || state.magnetsDirty) return false;
    var p = state.pointer;
    var items = state.magnetItems;
    var any = false;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var el = item.el;
      var st = item.st || (item.st = magnetState(el));
      if (!st) continue;
      if (!item.live) {
        if (st.set) {
          st.x = 0; st.y = 0; st.set = false; st.css = '';
          el.style.translate = '';
          el.classList.remove('dopa-magnet-active');
        }
        continue;
      }
      var r = item.rect;
      var tx = 0, ty = 0;
      if (p.active && r.width > 1 && r.height > 1) {
        if (el.classList.contains('reveal') && !el.classList.contains('in')) {
          tx = 0; ty = 0;
        } else {
          var cx = r.left + r.width / 2;
          var cy = r.top + r.height / 2;
          var dx = p.x - cx;
          var dy = p.y - cy;
          var reach = Math.max(r.width, r.height) / 2 + 30;
          var dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < reach) {
            var big = (r.width + r.height) / 2 > 260;
            var pull = big ? 0.085 : 0.19;
            var falloff = 1 - dist / reach;
            tx = clamp(dx * pull * (0.45 + falloff * 0.9), -9, 9);
            ty = clamp(dy * pull * (0.45 + falloff * 0.9), -9, 9);
          }
        }
      }
      var k = Math.min(1, dt * 13);
      st.x += (tx - st.x) * k;
      st.y += (ty - st.y) * k;
      /* keep the loop alive only while the magnet is still travelling toward
         its target: a non-zero target that has converged must not hold it */
      var moving = Math.abs(tx - st.x) > 0.05 || Math.abs(ty - st.y) > 0.05;
      var shouldSet = Math.abs(st.x) > 0.05 || Math.abs(st.y) > 0.05;
      if (shouldSet || st.set) {
        var css = shouldSet ? st.x.toFixed(2) + 'px ' + st.y.toFixed(2) + 'px' : '';
        if (css !== st.css) {
          st.css = css;
          el.style.translate = css;
          if (shouldSet !== st.set) el.classList.toggle('dopa-magnet-active', shouldSet);
        }
      }
      st.set = shouldSet;
      if (moving) any = true;
    }
    return any;
  }

  /* ── cursor + particles canvas ───────────────────────────────── */
  function pushParticle(p) {
    if (state.particles.length > 170) state.particles.splice(0, state.particles.length - 170);
    state.particles.push(p);
  }

  function spawnClickFx(x, y, interactive) {
    if (!state.rich) return;
    /* DOM ring rides at z-index 140 so the ripple is visible on top of panels */
    var ring = doc.createElement('span');
    ring.className = 'dopa-ripple';
    ring.setAttribute('aria-hidden', 'true');
    ring.style.left = x + 'px';
    ring.style.top = y + 'px';
    ring.style.setProperty('--dopa-ripple-r', interactive ? '46' : '34');
    doc.body.appendChild(ring);
    setTimeout(function () { if (ring.parentNode) ring.parentNode.removeChild(ring); }, 620);

    state.ripples.push({ x: x, y: y, r0: 5, r1: interactive ? 52 : 38, age: 0, dur: interactive ? 0.54 : 0.46, alpha: 0.5, w: 1.7 });
    state.ripples.push({ x: x, y: y, r0: 2, r1: interactive ? 29 : 20, age: 0, dur: 0.4, alpha: 0.32, w: 1.1 });
    var n = interactive ? 9 : 6;
    for (var i = 0; i < n; i++) {
      var ang = rand(0, TAU);
      var sp = rand(55, interactive ? 210 : 160);
      var type = i % 3 === 0 ? 'star' : (i % 3 === 1 ? 'mote' : 'feather');
      var life = rand(0.5, 1.05);
      pushParticle({
        type: type,
        x: x + Math.cos(ang) * rand(2, 8),
        y: y + Math.sin(ang) * rand(2, 8),
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - (type === 'feather' ? 12 : 0),
        size: type === 'star' ? rand(3, 6) : (type === 'mote' ? rand(1.4, 2.6) : rand(3.5, 6.5)),
        rot: rand(0, TAU),
        vr: rand(-7, 7),
        life: life, maxLife: life,
        alpha: type === 'mote' ? 0.75 : 0.85,
        gravity: type === 'feather' ? 70 : (type === 'star' ? 26 : 40),
        drag: type === 'feather' ? 2.2 : 1.7
      });
    }
    wake();
  }

  function spawnSparkles(x, y, count) {
    if (!state.rich) return;
    var n = count || 14;
    for (var i = 0; i < n; i++) {
      var ang = rand(0, TAU);
      var sp = rand(24, 130);
      var life = rand(0.6, 1.35);
      pushParticle({
        type: i % 5 === 0 ? 'mote' : 'star',
        x: x + rand(-10, 10),
        y: y + rand(-10, 10),
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - rand(10, 50),
        size: i % 5 === 0 ? rand(1.4, 2.4) : rand(2.6, 5.6),
        rot: rand(0, TAU),
        vr: rand(-4, 4),
        life: life, maxLife: life,
        alpha: 0.9,
        gravity: 18,
        drag: 1.5
      });
    }
    wake();
  }

  function updateFx(now, dt) {
    var active = false;
    var i;

    for (i = state.ripples.length - 1; i >= 0; i--) {
      var rp = state.ripples[i];
      rp.age += dt;
      if (rp.age >= rp.dur) state.ripples.splice(i, 1);
      else active = true;
    }

    for (i = state.particles.length - 1; i >= 0; i--) {
      var p = state.particles[i];
      p.life -= dt;
      if (p.life <= 0) { state.particles.splice(i, 1); continue; }
      var drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy = p.vy * drag + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      active = true;
    }

    var cur = state.cur;
    if (state.fine && cur.visible && !state.reduced) {
      var k = Math.min(1, dt * 15);
      cur.x += (cur.tx - cur.x) * k;
      cur.y += (cur.ty - cur.y) * k;
      var dx = cur.x - cur.ltx;
      var dy = cur.y - cur.lty;
      if (dx * dx + dy * dy > 1.4) {
        state.trail.push({ x: cur.x, y: cur.y, life: 1 });
        if (state.trail.length > 14) state.trail.shift();
        cur.ltx = cur.x;
        cur.lty = cur.y;
      }
      for (i = state.trail.length - 1; i >= 0; i--) {
        state.trail[i].life -= dt * 1.8;
        if (state.trail[i].life <= 0) state.trail.splice(i, 1);
      }
      if (Math.abs(cur.tx - cur.x) > 0.1 || Math.abs(cur.ty - cur.y) > 0.1) active = true;
      if (state.trail.length) active = true;
      if (now - cur.lastMove < 420) active = true;
    } else {
      state.trail.length = 0;
    }
    return active;
  }

  function starPath(g, r, inner) {
    g.beginPath();
    for (var i = 0; i < 8; i++) {
      var a = i * Math.PI / 4 - Math.PI / 2;
      var rr = (i % 2 === 0) ? r : r * inner;
      var x = Math.cos(a) * rr;
      var y = Math.sin(a) * rr;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
  }

  /* Box the next frame will ink: ripples, particles and trail points, padded
     for stroke width, star spikes and antialiasing, clamped to the viewport. */
  function fxBounds() {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    var pad = 8;
    var i, rp, p, t, r;
    for (i = 0; i < state.ripples.length; i++) {
      rp = state.ripples[i];
      r = Math.max(rp.r0, rp.r1) + pad;
      if (rp.x - r < x0) x0 = rp.x - r;
      if (rp.y - r < y0) y0 = rp.y - r;
      if (rp.x + r > x1) x1 = rp.x + r;
      if (rp.y + r > y1) y1 = rp.y + r;
    }
    for (i = 0; i < state.particles.length; i++) {
      p = state.particles[i];
      r = p.size + pad;
      if (p.x - r < x0) x0 = p.x - r;
      if (p.y - r < y0) y0 = p.y - r;
      if (p.x + r > x1) x1 = p.x + r;
      if (p.y + r > y1) y1 = p.y + r;
    }
    if (state.fine && state.cur.visible && !state.reduced) {
      for (i = 0; i < state.trail.length; i++) {
        t = state.trail[i];
        if (t.x - pad < x0) x0 = t.x - pad;
        if (t.y - pad < y0) y0 = t.y - pad;
        if (t.x + pad > x1) x1 = t.x + pad;
        if (t.y + pad > y1) y1 = t.y + pad;
      }
    }
    if (x0 === Infinity) return null;
    x0 = Math.max(0, Math.floor(x0));
    y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(state.w, Math.ceil(x1));
    y1 = Math.min(state.h, Math.ceil(y1));
    if (x1 <= x0 || y1 <= y0) return null;
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  function unionBounds(a, b) {
    if (!a) return b;
    if (!b) return a;
    return {
      x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0),
      x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1)
    };
  }

  function drawFx(now) {
    var g = state.ctx;
    if (!g) return;
    /* dirty-rect clear: pixels can only exist inside last frame's box and this
       frame's box, so union them and leave the rest of the viewport alone */
    var box = fxBounds();
    var clear = unionBounds(state.fxPrev, box);
    g.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    if (clear) g.clearRect(clear.x0, clear.y0, clear.x1 - clear.x0, clear.y1 - clear.y0);
    state.fxPrev = box;
    var ink = state.ink;
    var i;

    /* ripples */
    for (i = 0; i < state.ripples.length; i++) {
      var rp = state.ripples[i];
      var t = clamp(rp.age / rp.dur, 0, 1);
      var ease = 1 - Math.pow(1 - t, 2.2);
      var rad = rp.r0 + (rp.r1 - rp.r0) * ease;
      g.save();
      g.globalAlpha = rp.alpha * Math.pow(1 - t, 1.5);
      g.strokeStyle = ink;
      g.lineWidth = rp.w * (1 - t) + 0.4;
      g.beginPath();
      g.arc(rp.x, rp.y, rad, 0, TAU);
      g.stroke();
      if (t < 0.4) {
        g.globalAlpha = 0.22 * (1 - t / 0.4);
        g.fillStyle = ink;
        g.beginPath();
        g.arc(rp.x, rp.y, 7 * (1 - t), 0, TAU);
        g.fill();
      }
      g.restore();
    }

    /* particles: stars, motes, feathers */
    for (i = 0; i < state.particles.length; i++) {
      var p = state.particles[i];
      var a = p.alpha * clamp(p.life / p.maxLife, 0, 1);
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.rot);
      g.globalAlpha = a;
      g.fillStyle = ink;
      if (p.type === 'star') {
        starPath(g, p.size, 0.26);
        g.fill();
        g.globalAlpha = a * 0.5;
        g.strokeStyle = ink;
        g.lineWidth = 0.8;
        g.stroke();
      } else if (p.type === 'mote') {
        g.beginPath();
        g.arc(0, 0, p.size, 0, TAU);
        g.fill();
      } else {
        g.beginPath();
        g.moveTo(0, -p.size);
        g.quadraticCurveTo(p.size * 0.75, -p.size * 0.15, 0, p.size);
        g.quadraticCurveTo(-p.size * 0.45, -p.size * 0.1, 0, -p.size);
        g.fill();
      }
      g.restore();
    }

    /* ink trail (the pointer itself is the CSS tendril-ring cursor) */
    var cur = state.cur;
    if (state.fine && cur.visible && !state.reduced) {
      g.save();
      g.strokeStyle = ink;
      g.fillStyle = ink;
      g.lineCap = 'round';
      g.lineJoin = 'round';

      for (i = 1; i < state.trail.length; i++) {
        var p0 = state.trail[i - 1];
        var p1 = state.trail[i];
        var lp = clamp(p1.life, 0, 1);
        g.globalAlpha = lp * lp * 0.36;
        g.lineWidth = (lp * 2.2) + 0.5;
        g.beginPath();
        g.moveTo(p0.x, p0.y);
        g.lineTo(p1.x, p1.y);
        g.stroke();
      }

      g.restore();
    }
    state.fxDrawn = !!(state.particles.length || state.ripples.length || state.trail.length);
  }

  /* ── reward words ────────────────────────────────────────────── */
  function showReward(text, x, y) {
    if (state.reduced) return;
    var now = performance.now();
    if (now - state.lastRewardAt < 80) return;
    state.lastRewardAt = now;
    var node = doc.createElement('span');
    var glyph = /^[✦✧★◆◇]+$/.test(text);
    node.className = 'dopa-reward' + (glyph ? ' dopa-reward--glyph' : '');
    node.textContent = text;
    node.setAttribute('aria-hidden', 'true');
    node.style.left = clamp(x, 14, state.w - 14) + 'px';
    node.style.top = clamp(y - 14, 14, state.h - 14) + 'px';
    doc.body.appendChild(node);
    setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 1250);
  }

  function nextReward() {
    var text = REWARDS[state.rewardIdx % REWARDS.length];
    state.rewardIdx++;
    return text;
  }

  /* ── tarot whisper toast ─────────────────────────────────────── */
  function normKey(str) {
    return String(str == null ? '' : str).toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function findTarot(key) {
    var k = normKey(key);
    if (!k) return null;
    for (var i = 0; i < TAROT_DECK.length; i++) {
      var t = TAROT_DECK[i];
      if (normKey(t.name) === k || normKey(t.key) === k) return t;
    }
    return null;
  }

  function shuffleTarotOrder() {
    var order = TAROT_DECK.slice();
    for (var i = order.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0;
      var tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    state.tarotOrder = order;
    state.tarotPick = 0;
  }

  function nextTarot() {
    if (!state.tarotOrder.length || state.tarotPick >= state.tarotOrder.length) shuffleTarotOrder();
    return state.tarotOrder[state.tarotPick++];
  }

  function domSparkle(x, y, count) {
    if (state.reduced || state.lowPower) return;
    var n = count || 9;
    for (var i = 0; i < n; i++) {
      var ang = rand(-Math.PI, 0) + rand(-0.5, 0.5);
      var dist = rand(26, 76);
      var sp = doc.createElement('span');
      sp.className = 'dopa-spark';
      sp.setAttribute('aria-hidden', 'true');
      sp.textContent = i % 3 === 0 ? '✧' : '✦';
      sp.style.left = x + 'px';
      sp.style.top = y + 'px';
      sp.style.fontSize = rand(7, 14).toFixed(1) + 'px';
      sp.style.setProperty('--sx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      sp.style.setProperty('--sy', (Math.sin(ang) * dist - 6).toFixed(1) + 'px');
      sp.style.setProperty('--sr', rand(-90, 90).toFixed(0) + 'deg');
      sp.style.animationDelay = rand(0, 0.09).toFixed(2) + 's';
      doc.body.appendChild(sp);
      (function (node) {
        setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 1120);
      })(sp);
    }
  }

  function showTarot(cardOrKey, opts) {
    opts = opts || {};
    var el = state.tarotEl;
    if (!el) return;
    var card = null;
    if (cardOrKey && typeof cardOrKey === 'object') card = cardOrKey;
    else if (cardOrKey) card = findTarot(cardOrKey);
    if (!card) card = nextTarot();

    var tn = state.tarotNodes;
    if (tn) {
      if (tn.num) tn.num.textContent = card.num;
      if (tn.name) tn.name.textContent = card.name;
      if (tn.aph) tn.aph.textContent = card.aph;
      if (tn.sigil) tn.sigil.textContent = card.sigil;
    }

    el.classList.remove('is-show');
    void el.offsetWidth;
    el.classList.add('is-show');
    state.lastToastAt = performance.now();

    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.classList.remove('is-show'); }, 4600);

    var sx = opts.x, sy = opts.y;
    if (sx == null || sy == null) {
      var r = el.getBoundingClientRect();
      sx = r.left + r.width / 2;
      sy = r.top + r.height / 2;
    }
    if (state.rich) spawnSparkles(sx, sy, 14);
    domSparkle(sx, sy, state.rich ? 10 : 7);
  }

  /* ── fog wipe ────────────────────────────────────────────────── */
  function triggerFogWipe() {
    if (!state.fogEl || state.reduced || state.lowPower || document.hidden) return;
    var now = performance.now();
    /* a full-viewport wipe is the priciest animation left: keep it rare */
    if (now - state.lastFogAt < 1500) return;
    state.lastFogAt = now;
    var f = state.fogEl;
    f.classList.remove('is-wiping');
    void f.offsetWidth;
    f.classList.add('is-wiping');
    setTimeout(function () { f.classList.remove('is-wiping'); }, 1050);
  }

  function initFogWipe() {
    if (state.reduced || state.lowPower) return;
    if (!('IntersectionObserver' in window)) return;
    var secs = doc.querySelectorAll('main > section, .section');
    if (!secs.length) return;
    var start = performance.now();
    var seen = typeof WeakSet === 'function' ? new WeakSet() : null;
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        var en = entries[i];
        if (!en.isIntersecting) continue;
        var target = en.target;
        if (seen) {
          if (seen.has(target)) continue;
          seen.add(target);
        }
        if (performance.now() - start < 900) continue;
        if (document.hidden) continue;
        triggerFogWipe();
      }
    }, { threshold: 0.28 });
    for (var i = 0; i < secs.length; i++) {
      if (secs[i].id === 'hero') continue;
      try { io.observe(secs[i]); } catch (e) {}
    }
  }

  /* ── press springs ───────────────────────────────────────────── */
  var PRESS_SEL = 'button, .chip, .pg, .btn, .seq-item, .tarot-card, .nav-pill a, .nav-link';
  function pressSpring(target) {
    if (state.reduced || state.lowPower) return;
    var node = target && target.closest ? target.closest(PRESS_SEL) : null;
    if (!node || node.disabled) return;
    node.classList.remove('dopa-press');
    void node.offsetWidth;
    node.classList.add('dopa-press');
    if (node.__dopaPressTimer) clearTimeout(node.__dopaPressTimer);
    node.__dopaPressTimer = setTimeout(function () { node.classList.remove('dopa-press'); }, 340);
  }

  /* ── page transitions ────────────────────────────────────────── */
  function crossDocVT() {
    try {
      return ('onpagereveal' in window) &&
        !!(window.CSS && CSS.supports && CSS.supports('selector(::view-transition-old(root))'));
    } catch (e) { return false; }
  }

  function isTransitionTarget(url) {
    var p = url.pathname || '';
    if (/(^|\/)(index\.html|chess\.html)$/i.test(p)) return true;
    if (/\/$/.test(p) || p === '') return true;
    return false;
  }

  function transitionTo(href) {
    if (state.transitionBusy) return;
    state.transitionBusy = true;
    try { sessionStorage.setItem('atlas-dopa-nav', '1'); } catch (e) {}
    var c = state.curtainEl;
    if (c) {
      c.classList.remove('is-revealing');
      c.classList.remove('is-wiping');
      void c.offsetWidth;
      c.classList.add('is-wiping');
    }
    var go = function () {
      try { window.location.assign(href); } catch (e) { window.location.href = href; }
    };
    setTimeout(go, c ? 355 : 0);
  }

  function handleEntryCurtain() {
    var flag = '';
    try { flag = sessionStorage.getItem('atlas-dopa-nav') || ''; sessionStorage.removeItem('atlas-dopa-nav'); } catch (e) {}
    if (!flag) return;
    if (!state.reduced && state.curtainEl && !doc.getElementById('intro')) {
      var c = state.curtainEl;
      c.classList.add('is-revealing');
      setTimeout(function () { c.classList.remove('is-revealing'); }, 560);
      return;
    }
    state.transitionBusy = false;
  }

  /* ── click handling ──────────────────────────────────────────── */
  function onFeedbackClick(e) {
    if (state.reduced) return;
    var target = e.target;
    if (isEditable(target)) return;
    if (target && target.closest) {
      if (target.closest('.tarot-card, [data-tarot]')) return; /* tarot handles its own feedback */
      var seq = target.closest('.seq-item, [data-sequence]');
      if (seq) {
        var x = e.clientX, y = e.clientY;
        if (!x && !y) {
          var r = seq.getBoundingClientRect();
          x = r.left + r.width / 2; y = r.top + r.height / 2;
        }
        showReward('Sequence +1', x, y);
        return;
      }
    }
    var interactive = !!(target && target.closest && target.closest(INTERACTIVE_SEL));
    if (!interactive && Math.random() > 0.36) return;
    var x = e.clientX, y = e.clientY;
    if (!x && !y) return;
    showReward(nextReward(), x, y);
  }

  function onTarotClick(e) {
    var target = e.target;
    if (!target || !target.closest) return;
    var card = target.closest('.tarot-card, [data-tarot]');
    if (!card) return;
    var key = card.getAttribute('data-tarot') || '';
    if (!key) {
      var holder = card.closest('[data-tarot]');
      if (holder) key = holder.getAttribute('data-tarot') || '';
    }
    var x = e.clientX, y = e.clientY;
    if (!x && !y) {
      var r = card.getBoundingClientRect();
      x = r.left + r.width / 2; y = r.top + r.height / 2;
    }
    showTarot(key || null, { x: x, y: y, force: true });
  }

  function onNavClick(e) {
    if (e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var target = e.target;
    if (!target || !target.closest) return;

    if (target.closest('[data-scroll-top]') && !target.closest('a[href]')) {
      if (state.reduced) return;
      e.preventDefault();
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) { window.scrollTo(0, 0); }
      return;
    }

    var link = target.closest('a[href]');
    if (!link) return;
    if (link.hasAttribute('download')) return;
    if (link.hasAttribute('data-no-transition')) return;
    if (link.target && link.target !== '_self') return;
    var hrefAttr = link.getAttribute('href') || '';
    if (!hrefAttr) return;
    var url;
    try { url = new URL(hrefAttr, location.href); } catch (err) { return; }
    if (!/^(https?|file):$/.test(url.protocol)) return;
    var sameOrigin = (url.origin === location.origin) ||
      (location.protocol === 'file:' && url.protocol === 'file:');
    if (!sameOrigin) return;

    var samePage = url.pathname === location.pathname && url.search === location.search;

    if (samePage) {
      if (!url.hash || url.hash.length <= 1) return;
      var id = '';
      try { id = decodeURIComponent(url.hash.slice(1)); } catch (err) { return; }
      var dest = doc.getElementById(id);
      if (!dest) {
        try { dest = doc.querySelector('[name="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]'); } catch (err2) {}
      }
      if (!dest) return;
      if (state.reduced) return; /* native anchor jump */
      e.preventDefault();
      try { dest.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err3) { dest.scrollIntoView(); }
      try { history.pushState(null, '', url.hash); } catch (err4) {}
      return;
    }

    if (!isTransitionTarget(url)) return;
    if (state.reduced) return;
    if (crossDocVT()) return; /* CSS @view-transition handles the wipe */
    e.preventDefault();
    transitionTo(url.href);
  }

  /* ── pointer / input events ──────────────────────────────────── */
  function setCursorPointer(e) {
    if (!state.rich || !state.fine) return;
    var cur = state.cur;
    if (!cur.visible) {
      cur.x = cur.tx = e.clientX;
      cur.y = cur.ty = e.clientY;
      cur.ltx = cur.x; cur.lty = cur.y;
      cur.visible = true;
      setRootClass('dopa-cursor', true);
    }
    cur.tx = e.clientX;
    cur.ty = e.clientY;
    cur.lastMove = performance.now();
  }

  function bindEvents() {
    window.addEventListener('pointermove', function (e) {
      /* touch, reduced-motion and low-power run no pointer effects at all:
         nothing may read state.pointer, so the frame loop is not woken */
      if (!state.rich || !state.fine) return;
      var wasActive = state.pointer.active;
      state.pointer.x = e.clientX;
      state.pointer.y = e.clientY;
      state.pointer.active = true;
      /* rect reads, tilt and the spring update all happen once per frame in
         step(), never inside the input handler */
      if (!wasActive) { state.heroRectDirty = true; state.magnetsDirty = true; }
      if (state.heroRectDirty) state.heroRectPending = true;
      if (state.magnetsDirty) state.magnetRectPending = true;
      state.tiltTarget = e.target;
      state.tiltDirty = true;
      setCursorPointer(e);
      wake();
    }, { passive: true });

    window.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!state.pointer.active) {
        state.heroRectDirty = true;
        state.magnetsDirty = true;
      }
      if (state.heroRectDirty) state.heroRectPending = true;
      if (state.magnetsDirty) state.magnetRectPending = true;
      state.pointer.x = e.clientX;
      state.pointer.y = e.clientY;
      state.pointer.active = true;
      if (state.rich && state.fine) {
        var cur = state.cur;
        if (!cur.visible) {
          cur.x = cur.tx = e.clientX;
          cur.y = cur.ty = e.clientY;
          cur.ltx = cur.x; cur.lty = cur.y;
          cur.visible = true;
          setRootClass('dopa-cursor', true);
        }
        cur.tx = e.clientX;
        cur.ty = e.clientY;
        cur.lastMove = performance.now();
      }
      var editable = isEditable(e.target);
      var interactive = !!(e.target && e.target.closest && e.target.closest(INTERACTIVE_SEL));
      if (state.rich && !editable) spawnClickFx(e.clientX, e.clientY, interactive);
      pressSpring(e.target);
      if (state.rich) wake();
    }, { passive: true });

    function releasePointer() {
      state.pointer.active = false;
      state.cur.visible = false;
      if (root.classList.contains('dopa-cursor')) setRootClass('dopa-cursor', false);
      if (state.heroEl) state.heroEl.classList.remove('dopa-spot-on');
      state.spot.active = false; state.spot.was = false;
      resetTilt();
      /* the pointer returns to a rect layout nothing has measured yet */
      state.heroRectDirty = true;
      state.magnetsDirty = true;
    }

    root.addEventListener('pointerleave', function () {
      state.trail.length = 0;
      releasePointer();
      wake();
    });
    window.addEventListener('blur', function () {
      state.trail.length = 0;
      releasePointer();
      wake();
    });

    doc.addEventListener('click', onFeedbackClick);
    doc.addEventListener('click', onTarotClick);
    doc.addEventListener('click', onNavClick);

    doc.addEventListener('atlas-birds-burst', function (e) {
      if (state.reduced) return;
      var d = (e && e.detail) || {};
      var x = d.x == null ? state.w * 0.5 : d.x;
      var y = d.y == null ? state.h * 0.35 : d.y;
      showReward('Sequence +1', x, y);
      if (state.rich) spawnSparkles(x, y, 12);
    });

    window.addEventListener('scroll', function () {
      /* passive + rAF-batched: the handler only flags, processScroll() runs in
         the frame loop and owns the tilt reset and all style writes */
      state.scrollDirty = true;
      wake();
    }, { passive: true });

    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        resizeTimer = 0;
        resizeCanvas();
        refreshScrollMetrics();
        state.heroRectDirty = true;
        refreshHeroRect();
        refreshMagnets();
        state.scrollDirty = true;
        state.ratio = -1;
        wake();
      }, 120);
    }, { passive: true });

    /* cached scroll metrics: refreshed when the document can change height,
       so a scroll frame never reads scrollHeight/innerHeight */
    window.addEventListener('load', function () {
      refreshScrollMetrics();
      state.scrollDirty = true;
      wake();
    }, { once: true });

    if (window.ResizeObserver) {
      try {
        var metricsObserver = new ResizeObserver(function () {
          var idleBefore = state.scrollIdle;
          var maxBefore = state.maxScroll;
          refreshScrollMetrics();
          if (idleBefore !== state.scrollIdle || maxBefore !== state.maxScroll) {
            state.scrollDirty = true;
            wake();
          }
        });
        if (doc.body) metricsObserver.observe(doc.body);
        metricsObserver.observe(root);
      } catch (e) {}
    }

    doc.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        state.running = false;
        if (state.raf) cancelAnimationFrame(state.raf);
        state.raf = 0;
        /* pauses the marquee track work the compositor would otherwise keep doing */
        setRootClass('dopa-page-hidden', true);
      } else {
        setRootClass('dopa-page-hidden', false);
        wake();
      }
      syncHeroScanTimer();
    });

    onMedia(reducedQuery, function () { readFlags(); applyModeClasses(); initHeroScan(); if (state.rich) wake(); });
    onMedia(fineQuery, function () { readFlags(); applyModeClasses(); wake(); });

    window.addEventListener('atlas-theme', function () {
      readColors();
      wake();
    });

    try {
      /* theme flips arrive through the 'atlas-theme' event; only a runtime
         low-power class change needs this observer (dopa-cursor class churn
         used to force a style read + frame here on every pointer enter) */
      new MutationObserver(function () {
        var low = root.classList.contains('low-power') ||
          !!(navigator.connection && navigator.connection.saveData);
        if (low !== state.lowPower) {
          readFlags();
          applyModeClasses();
          initHeroScan();
          wake();
        }
      }).observe(root, { attributes: true, attributeFilter: ['class'] });
    } catch (e) {}

    window.addEventListener('pageshow', function (e) {
      if (e.persisted) {
        state.transitionBusy = false;
        if (state.curtainEl) state.curtainEl.classList.remove('is-wiping', 'is-revealing');
      }
    });

    /* dynamic content: cards, reveals, marquee slots, magnets */
    if (window.MutationObserver) {
      var pending = 0;
      var pendingRoots = [];
      var pendingFull = false;
      var mo = new MutationObserver(function (mutations) {
        var relevant = false;
        var pbarTouched = false;
        for (var i = 0; i < mutations.length; i++) {
          var added = mutations[i].addedNodes;
          var removed = mutations[i].removedNodes;
          /* only the direction that can change the answer needs the subtree
             query: added nodes when the page has no #pbar, removed when it has */
          if (!pbarTouched) {
            if (!state.hasPbar && touchesPbar(added)) pbarTouched = true;
            else if (state.hasPbar && touchesPbar(removed)) pbarTouched = true;
          }
          if (!added || !added.length) continue;
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (n.nodeType !== 1) continue;
            if (!n.matches) continue;
            if (!(n.matches(RELEVANT_ADDED) || (n.querySelector && n.querySelector(RELEVANT_ADDED)))) continue;
            relevant = true;
            /* new nodes can only live in the added subtree: scope to it */
            if (pendingFull) continue;
            if (pendingRoots.length < 40) pendingRoots.push(n);
            else { pendingFull = true; pendingRoots = []; }
          }
        }
        if (pbarTouched) {
          refreshPbar();
          state.scrollDirty = true;
          wake();
        }
        if (!relevant) return;
        if (pending) clearTimeout(pending);
        pending = setTimeout(function () {
          pending = 0;
          var scopes = pendingFull ? [doc] : pendingRoots;
          pendingFull = false;
          pendingRoots = [];
          for (var s = 0; s < scopes.length; s++) {
            assignStagger(scopes[s]);
            enhanceMarquee(scopes[s]);
            initCounters(scopes[s]);
          }
          refreshMagnets();
          refreshScrollMetrics();
        }, 130);
      });
      try { mo.observe(doc.body, { childList: true, subtree: true }); } catch (e) {}
    }
  }

  /* ── boot ─────────────────────────────────────────────────────── */
  function boot() {
    if (state.booted) return;
    if (!doc.body) return;
    state.booted = true;

    readFlags();
    applyModeClasses();
    readColors();
    ensureFxDom();
    refreshScrollMetrics();
    state.heroRectDirty = true;
    refreshHeroRect();
    initReveal();
    initCounters();
    initFogWipe();
    initHeroScan();
    refreshMagnets();
    bindEvents();
    handleEntryCurtain();
    state.scrollDirty = true;
    wake();
  }

  window.AtlasEffects = {
    showTarot: function (key) { showTarot(key, { force: true }); },
    refresh: function () {
      assignStagger(doc);
      enhanceMarquee(doc);
      refreshMagnets();
      initCounters();
      refreshPbar();
      refreshScrollMetrics();
      state.scrollDirty = true;
      state.heroRectDirty = true;
      wake();
    }
  };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
