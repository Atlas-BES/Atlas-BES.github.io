/* ══════════════════════════════════════════════════════════════════
   ATLAS — The Void Fog Edition
   Vanilla JS: theme (paper fog / dark-blue cloth), navigation, scroll
   chrome, reveal, lamp, orbit ring, spotlight, sequence ladder, tarot
   flip, live GitHub ledger + archive with cached fallback.

   Hooks exposed to the other modules (never required, never awaited):
   - window theme event: 'atlas-theme' → detail: { theme: 'light'|'dark' }
   - html[data-theme], html.low-power, html.reveal-armed + .reveal.in
   - #pbar, #totop, #lamp, #orbitTextPath, #roomToggle (owned by
     void-scene.js — app.js never binds it)
   - .stat [data-count], .spot (--mx/--my), [data-tilt],
     .tarot-card[data-tarot] (.is-flipped + aria-pressed),
     .seq-item[data-sequence] (.is-active + aria-expanded)
   ══════════════════════════════════════════════════════════════════ */
'use strict';

document.documentElement.classList.add('js');

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isLowPower = () => document.documentElement.classList.contains('low-power');

function on(el, type, handler, opts) {
  if (el) el.addEventListener(type, handler, opts);
}

/* Non-critical work rides an idle callback so it never lands on the first
   paint (requestIdleCallback where it exists, a short timeout elsewhere). */
function idle(fn, timeout = 1500) {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => fn(), { timeout });
  } else {
    setTimeout(fn, 120);
  }
}

/* One visibilitychange listener, fanned out to every module that has to stop
   its timers while the tab is in the background. */
const pageHidden = { value: document.hidden };
const pageVisibilitySubs = [];
on(document, 'visibilitychange', () => {
  pageHidden.value = document.hidden;
  pageVisibilitySubs.forEach((cb) => { try { cb(pageHidden.value); } catch (_) {} });
});
function onPageVisibility(cb) { pageVisibilitySubs.push(cb); }

/* One IntersectionObserver for the hero cover, shared by the orbit ring, the
   maggot crawl and the stylesheet's pause hook — instead of three observers
   watching the same element. */
const heroWatch = { visible: true, subs: [], io: null };
function onHeroVisibility(cb) {
  heroWatch.subs.push(cb);
  if (heroWatch.io) { cb(heroWatch.visible); return; }
  const hero = document.getElementById('hero');
  if (!hero || !('IntersectionObserver' in window)) { cb(heroWatch.visible); return; }
  heroWatch.io = new IntersectionObserver((entries) => {
    heroWatch.visible = entries[0].isIntersecting;
    heroWatch.subs.forEach((sub) => { try { sub(heroWatch.visible); } catch (_) {} });
  }, { rootMargin: '80px' });
  heroWatch.io.observe(hero);
  /* the observer's first callback delivers the current state to every sub */
}

/* ────────────────────────────────────────────────────────────────
   0. On-demand art — the Sequence motifs and Tarot engravings ship
   as their own bundle and are only fetched once a feature needs them.
   ──────────────────────────────────────────────────────────────── */
const ART_SRC = 'assets/art.min.js?v=7';
let artPromise = null;

function ensureArt() {
  if (artPromise) return artPromise;
  artPromise = new Promise((resolve) => {
    /* an older single bundle already carried the art inline */
    if (window.PHASE_MOTIFS && window.TAROT_ART) { resolve(); return; }
    const s = document.createElement('script');
    s.src = ART_SRC;
    s.async = true;
    /* a missing bundle must never break the page — the features degrade */
    s.onload = () => resolve();
    s.onerror = () => resolve();
    document.head.appendChild(s);
  });
  return artPromise;
}

/* ────────────────────────────────────────────────────────────────
   1. Theme — stored under the same key as the previous edition
   ──────────────────────────────────────────────────────────────── */
const THEME_KEY = 'atlas-theme-v1';
const THEME_COLORS = { light: '#d6d5d2', dark: '#0a1220' };

function announceTheme(theme) {
  try {
    window.dispatchEvent(new CustomEvent('atlas-theme', { detail: { theme } }));
  } catch (_) {}
}

function applyTheme(theme, persist = true) {
  const next = theme === 'dark' ? 'dark' : 'light';
  const dark = next === 'dark';
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;

  const btn = $('#themeToggle');
  if (btn) {
    btn.setAttribute('aria-label', dark ? 'Switch to the gray-fog paper theme' : 'Switch to the dark cloth theme');
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    btn.title = dark ? 'Switch to the paper theme' : 'Switch to the dark cloth theme';
  }
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[next]);

  if (persist) {
    try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
  }
  announceTheme(next);
}

function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch (_) {}
  if (saved !== 'dark' && saved !== 'light') {
    saved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  applyTheme(saved, false);

  on($('#themeToggle'), 'click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });

  /* keep tabs in sync when the user flips the theme elsewhere */
  window.addEventListener('storage', (e) => {
    if (e.key !== THEME_KEY || (e.newValue !== 'dark' && e.newValue !== 'light')) return;
    applyTheme(e.newValue, false);
  });

  /* follow the system only while the visitor has not chosen */
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (ev) => {
      let stored = null;
      try { stored = localStorage.getItem(THEME_KEY); } catch (_) {}
      if (stored === 'dark' || stored === 'light') return;
      applyTheme(ev.matches ? 'dark' : 'light', false);
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
  }
}

/* ────────────────────────────────────────────────────────────────
   2. Navigation — mobile drawer + active-section spy
   ──────────────────────────────────────────────────────────────── */
function initNav() {
  const nav = $('#siteNav');
  const toggle = $('#navToggle');
  if (!nav || !toggle) return;

  const isOpen = () => nav.classList.contains('open');
  function setOpen(open) {
    nav.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    document.body.classList.toggle('nav-open', open);
  }

  on(toggle, 'click', (e) => {
    e.stopPropagation();
    setOpen(!isOpen());
  });

  nav.addEventListener('click', (e) => {
    const link = e.target && e.target.closest ? e.target.closest('a') : null;
    if (link && isOpen()) setOpen(false);
  });

  document.addEventListener('click', (e) => {
    if (!isOpen()) return;
    if (e.target && e.target.closest && e.target.closest('#siteNav')) return;
    setOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) {
      setOpen(false);
      try { toggle.focus(); } catch (_) {}
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 980 && isOpen()) setOpen(false);
  }, { passive: true });

  /* scroll spy: highlight the section currently on stage */
  const links = $$('.nav-link[data-spy]', nav);
  if (!links.length || !('IntersectionObserver' in window)) return;
  const map = new Map();
  links.forEach((link) => {
    const target = document.getElementById(link.dataset.spy);
    if (target) map.set(target, link);
  });
  if (!map.size) return;

  const setActive = (active) => {
    links.forEach((link) => {
      const on_ = link === active;
      link.classList.toggle('active', on_);
      if (on_) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  };

  const spy = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) setActive(map.get(entry.target) || null);
    });
  }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });
  map.forEach((link, target) => spy.observe(target));
}

/* ────────────────────────────────────────────────────────────────
   3. Scroll chrome — progress bar, nav shadow, back-to-top
   ──────────────────────────────────────────────────────────────── */
function initScrollChrome() {
  const bar = $('#pbar');
  const toTop = $('#totop');
  const nav = $('#siteNav');
  let ticking = false;
  let maxScroll = 1;

  /* the document height only changes on resize or content growth — keep it
     cached so scrolling never reads layout (scrollHeight) per frame */
  function measure() {
    const doc = document.documentElement;
    maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
  }

  /* last values written, so a frame that changes nothing touches no DOM */
  let lastPct = -1;
  let lastShow = false;
  let lastScrolled = false;

  function update() {
    ticking = false;
    const ratio = clamp(window.scrollY / maxScroll, 0, 1);
    /* 0.2% steps: the bar is 3px tall, and the stylesheet already eases it */
    const pct = Math.round(ratio * 500) / 5;
    if (bar && pct !== lastPct) { lastPct = pct; bar.style.width = pct.toFixed(1) + '%'; }
    const show = window.scrollY > 460;
    if (toTop && show !== lastShow) { lastShow = show; toTop.classList.toggle('show', show); }
    const scrolled = window.scrollY > 24;
    if (nav && scrolled !== lastScrolled) { lastScrolled = scrolled; nav.classList.toggle('scrolled', scrolled); }
  }
  function request() {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }
  function remeasure() {
    measure();
    request();
  }
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', remeasure, { passive: true });
  window.addEventListener('load', remeasure, { once: true });
  if ('ResizeObserver' in window) {
    try { new ResizeObserver(remeasure).observe(document.body); } catch (_) {}
  }
  measure();
  update();

  const scrollTop = () => {
    try {
      window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    } catch (_) {
      window.scrollTo(0, 0);
    }
  };
  on(toTop, 'click', scrollTop);
  $$('[data-scroll-top]').forEach((btn) => on(btn, 'click', scrollTop));
}

/* ────────────────────────────────────────────────────────────────
   4. Scroll reveal — armed by JS so content is visible without it
   ──────────────────────────────────────────────────────────────── */
let revealObserver = null;

function initReveal() {
  /* tells effects.js not to arm a second reveal observer */
  window.__atlasReveal = true;
  const els = $$('.reveal');
  if (!els.length) return;

  if (!('IntersectionObserver' in window) || reducedMotion.matches || isLowPower()) {
    els.forEach((el) => el.classList.add('in'));
    return;
  }

  document.documentElement.classList.add('reveal-armed');

  revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });

  els.forEach((el) => revealObserver.observe(el));

  /* safety net: whatever happens to the observer, content ends visible */
  const sweep = () => {
    $$('.reveal:not(.in)').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * 1.15) el.classList.add('in');
    });
  };
  window.addEventListener('load', () => setTimeout(sweep, 2600), { once: true });
  setTimeout(sweep, 4000);
}

function observeReveal(el) {
  if (!el) return;
  if (!revealObserver) { el.classList.add('in'); return; }
  revealObserver.observe(el);
}

/* ────────────────────────────────────────────────────────────────
   5. Lamp — soft-light glow that follows the pointer
   ──────────────────────────────────────────────────────────────── */
function initLamp() {
  const lamp = document.getElementById('lamp');
  if (!lamp) return;

  const fine = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  if (!fine || reducedMotion.matches || isLowPower()) {
    lamp.style.display = 'none';
    return;
  }

  let tx = window.innerWidth / 2;
  let ty = 200;
  let x = tx;
  let y = ty;
  let parked = true;
  let lastWrite = '';

  function frame() {
    if (pageHidden.value) { parked = true; return; }
    x += (tx - x) * 0.08;
    y += (ty - y) * 0.08;
    const transform = 'translate3d(' + (x - 280).toFixed(1) + 'px,' + (y - 280).toFixed(1) + 'px,0)';
    if (transform !== lastWrite) { lastWrite = transform; lamp.style.transform = transform; }
    /* park the loop as soon as the glow has caught up with the pointer: the
       old 1.5s tail kept a frame callback alive after it had settled */
    if (Math.abs(tx - x) + Math.abs(ty - y) > 0.5) {
      requestAnimationFrame(frame);
    } else {
      parked = true;
    }
  }

  window.addEventListener('pointermove', (e) => {
    tx = e.clientX;
    ty = e.clientY;
    if (parked) { parked = false; requestAnimationFrame(frame); }
  }, { passive: true });

  frame();
}

/* ────────────────────────────────────────────────────────────────
   6. Orbit tagline — text circles the wordmark on an ellipse
   ──────────────────────────────────────────────────────────────── */
function initOrbit() {
  const tp = document.getElementById('orbitTextPath');
  if (!tp) return;
  tp.setAttribute('startOffset', '0%');
  if (reducedMotion.matches || isLowPower()) return;

  let visible = true;
  let timer = 0;
  let offset = 0;          /* percent of the loop */
  const speed = 1.7;       /* percent per second */
  const PERIOD = 160;      /* ms per write: startOffset re-lays out SVG text */
  let last = 0;

  const stopped = () => pageHidden.value || !visible || reducedMotion.matches || isLowPower();

  /* a timer, not requestAnimationFrame: six writes a second is the whole
     animation, so there is no reason to wake the frame loop 60 times for it */
  function step() {
    timer = 0;
    if (stopped()) { last = 0; return; }
    const now = performance.now();
    if (!last) last = now;
    const dt = Math.min((now - last) / 1000, 0.5);
    last = now;
    offset = (offset + dt * speed) % 100;
    tp.setAttribute('startOffset', offset.toFixed(2) + '%');
    timer = setTimeout(step, PERIOD);
  }

  function sync() {
    if (timer || stopped()) return;
    last = 0;
    timer = setTimeout(step, PERIOD);
  }
  function stop() {
    clearTimeout(timer);
    timer = 0;
  }

  onHeroVisibility((isVisible) => { visible = isVisible; if (visible) sync(); });
  onPageVisibility((hidden) => { if (hidden) stop(); else sync(); });
  if (typeof reducedMotion.addEventListener === 'function') {
    reducedMotion.addEventListener('change', () => {
      if (reducedMotion.matches) stop();
      else sync();
    });
  }
  sync();
}

/* ────────────────────────────────────────────────────────────────
   6b. Hero offscreen — a single root class lets the stylesheet pause
   the hero's animations while the cover is out of view.
   ──────────────────────────────────────────────────────────────── */
function initHeroOff() {
  if (!document.getElementById('hero')) return;
  const root = document.documentElement;
  onHeroVisibility((visible) => root.classList.toggle('hero-off', !visible));
}

/* ────────────────────────────────────────────────────────────────
   7. Spotlight — pointer position feeds --mx/--my on .spot panels
   ──────────────────────────────────────────────────────────────── */
function initSpotlight() {
  if (reducedMotion.matches || isLowPower()) return;
  if (!window.matchMedia || !window.matchMedia('(pointer: fine)').matches) return;

  let pending = null;
  let raf = 0;
  let active = null;      /* the .spot under the pointer, resolved on pointerover */
  let lastEl = null;
  let lastRect = null;
  let rectDirty = true;
  let lastMx = '';
  let lastMy = '';

  function markRectDirty() { rectDirty = true; }
  window.addEventListener('scroll', markRectDirty, { passive: true });
  window.addEventListener('resize', markRectDirty, { passive: true });

  function flush() {
    raf = 0;
    if (!pending) return;
    const { el, cx, cy } = pending;
    pending = null;
    /* one rect read per hovered panel, not one per pointermove frame */
    if (rectDirty || el !== lastEl || !lastRect) {
      lastEl = el;
      lastRect = el.getBoundingClientRect();
      rectDirty = false;
    }
    const r = lastRect;
    if (!r.width || !r.height) return;
    const mx = (((cx - r.left) / r.width) * 100).toFixed(1) + '%';
    const my = (((cy - r.top) / r.height) * 100).toFixed(1) + '%';
    /* a custom property write invalidates the panel, so only write on change */
    if (mx !== lastMx) { lastMx = mx; el.style.setProperty('--mx', mx); }
    if (my !== lastMy) { lastMy = my; el.style.setProperty('--my', my); }
  }

  /* the hovered panel is resolved once per enter, so a pointer move costs one
     coordinate read instead of a closest() walk over the whole page */
  on(document, 'pointerover', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('.spot') : null;
    if (el === active) return;
    active = el;
    lastMx = '';
    lastMy = '';
    rectDirty = true;
  }, { passive: true });

  on(document, 'pointermove', (e) => {
    if (!active) return;
    pending = { el: active, cx: e.clientX, cy: e.clientY };
    if (!raf) raf = requestAnimationFrame(flush);
  }, { passive: true });
}

/* ────────────────────────────────────────────────────────────────
   7b. Maggots — crawling over the ATLAS letters
   ──────────────────────────────────────────────────────────────── */
const MAGGOT_BODY = 'M-8 0C-8-3-5-3.5-3-1.5-1 .5 1 .5 3-1.5 5-3.5 8-3 8 0 8 3 5 3.5 3 1.5 1-.5-1-.5-3 1.5-5 3.5-8 3-8 0Z';
const MAGGOT_SEG = 'M-4-2.2v3.6M-1-2.6v4.4M2-2.6v4.4M5-2.4v3.8';
// Letter-stroke paths traced over ATLAS (cap ~88, baseline ~176 in the
// 600×260 hero viewBox), plus a few long crawls along top and baseline.
const MAGGOT_RUNS = [
  // A (first): left leg up, crossbar, right leg
  { d: 'M158 176L183 92', dur: '5s', begin: '0s', scale: .8 },
  { d: 'M166 142L198 142', dur: '4.8s', begin: '-1.2s', scale: .7 },
  { d: 'M208 176L183 92', dur: '5.4s', begin: '-2.6s', scale: .85 },
  // T: bar and stem
  { d: 'M214 92L268 92', dur: '4.4s', begin: '-3.1s', scale: .75 },
  { d: 'M241 92L241 176', dur: '4.6s', begin: '-.8s', scale: .8 },
  // L: stem and foot
  { d: 'M284 92L284 176', dur: '4.9s', begin: '-2s', scale: .8 },
  { d: 'M284 176L322 176', dur: '3.4s', begin: '-.4s', scale: .7 },
  // A (second): legs and crossbar
  { d: 'M330 176L355 92', dur: '5.1s', begin: '-1.7s', scale: .85 },
  { d: 'M338 142L372 142', dur: '4.5s', begin: '-3.4s', scale: .7 },
  { d: 'M380 176L355 92', dur: '4.7s', begin: '-.9s', scale: .8 },
  // S: full curve
  { d: 'M446 108C442 92 418 88 406 100 392 114 408 128 424 138 444 148 448 166 426 174 408 180 392 170 390 158', dur: '7.2s', begin: '-2.2s', scale: .85 },
  { d: 'M446 108C442 92 418 88 406 100 392 114 408 128 424 138 444 148 448 166 426 174 408 180 392 170 390 158', dur: '6.4s', begin: '-4.8s', scale: .65 },
  // long crawls: over the caps and along the baseline
  { d: 'M150 82L450 82', dur: '16s', begin: '-3s', scale: .85 },
  { d: 'M450 182L150 182', dur: '18s', begin: '-9s', scale: .8 },
  { d: 'M150 182L450 182', dur: '21s', begin: '-5s', scale: .7 },
  // outer loop for depth
  { d: 'M140 130C140 45 240 30 300 30 360 30 460 45 460 130 460 215 360 230 300 230 240 230 140 215 140 130Z', dur: '26s', begin: '-12s', scale: .75 },
];

function renderMaggots(svg, runs) {
  svg.innerHTML = runs.map((m) => `
    <g class="maggot">
      <g transform="scale(${m.scale.toFixed(2)})">
        <path class="maggot-body" d="${MAGGOT_BODY}"/>
        <path class="maggot-seg" d="${MAGGOT_SEG}"/>
      </g>
      <animateMotion dur="${m.dur}" begin="${m.begin}" repeatCount="indefinite" rotate="auto" keyPoints="0;1;0" keyTimes="0;.5;1" calcMode="linear" path="${m.d}"/>
    </g>`).join('');
}

function initMaggots() {
  const svg = $('.hero-maggots');
  const core = $('.hero-core');
  const stage = svg && svg.closest('.hero-stage');
  if (!svg || !core || !stage) return;
  if (reducedMotion.matches) return;

  /* one Range for every glyph box: creating one per character was pure garbage */
  const range = document.createRange();
  let builtWidth = 0;

  // Measure the real rendered glyphs (the display font's metrics differ
  // from any hard-coded guess), then lay the runs along their boxes.
  function build() {
    const sr = stage.getBoundingClientRect();
    if (!sr.width || !sr.height) return;
    builtWidth = sr.width;
    const kx = 600 / sr.width;
    const ky = 260 / sr.height;
    const node = Array.from(core.childNodes).find((n) => n.nodeType === 3 && n.textContent.trim());
    const runs = [];

    if (node) {
      const text = node.textContent;
      const rects = [];
      for (let i = 0; i < text.length; i++) {
        if (!text[i].trim()) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const r = range.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        rects.push(r);
        const x0 = (r.left - sr.left) * kx + r.width * kx * .12;
        const x1 = (r.right - sr.left) * kx - r.width * kx * .12;
        const yT = (r.top - sr.top) * ky + r.height * ky * .1;
        const yB = (r.bottom - sr.top) * ky - r.height * ky * .08;
        const f = (n) => n.toFixed(1);
        // climb up each side of the letter, crawl across its crown
        runs.push({ d: `M${f(x0)} ${f(yB)}L${f(x0)} ${f(yT)}`, dur: `${(3.4 + (i % 4) * .5).toFixed(1)}s`, begin: `-${(i * .7 + .2).toFixed(1)}s`, scale: .62 + (i % 3) * .12 });
        runs.push({ d: `M${f(x1)} ${f(yB)}L${f(x1)} ${f(yT)}`, dur: `${(3.8 + (i % 3) * .5).toFixed(1)}s`, begin: `-${(i * .9 + 1.1).toFixed(1)}s`, scale: .56 + (i % 3) * .12 });
        runs.push({ d: `M${f(x0)} ${f(yT)}L${f(x1)} ${f(yT)}`, dur: `${(2.9 + (i % 3) * .4).toFixed(1)}s`, begin: `-${(i * 1.3 + .5).toFixed(1)}s`, scale: .52 });
        // one climbs the baseline under the letter
        runs.push({ d: `M${f(x1)} ${f(yB)}L${f(x0)} ${f(yB)}`, dur: `${(3.1 + (i % 2) * .5).toFixed(1)}s`, begin: `-${(i * 1.1 + 2).toFixed(1)}s`, scale: .58 });
      }
      if (rects.length) {
        const f = (n) => n.toFixed(1);
        const left = (Math.min(...rects.map((r) => r.left)) - sr.left) * kx;
        const right = (Math.max(...rects.map((r) => r.right)) - sr.left) * kx;
        const top = (Math.min(...rects.map((r) => r.top)) - sr.top) * ky;
        const bottom = (Math.max(...rects.map((r) => r.bottom)) - sr.top) * ky;
        runs.push({ d: `M${f(left)} ${f(bottom + 4)}L${f(right)} ${f(bottom + 4)}`, dur: '17s', begin: '-4s', scale: .7 });
        runs.push({ d: `M${f(right)} ${f(top - 4)}L${f(left)} ${f(top - 4)}`, dur: '15s', begin: '-8s', scale: .65 });
        const cx = (left + right) / 2;
        const cy = (top + bottom) / 2;
        const rx = (right - left) / 2 + 18;
        const ry = (bottom - top) / 2 + 18;
        runs.push({
          d: `M${f(cx - rx)} ${f(cy)}C${f(cx - rx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy)}C${f(cx + rx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy)}Z`,
          dur: '26s', begin: '-12s', scale: .68,
        });
      }
    }

    renderMaggots(svg, runs.length ? runs : MAGGOT_RUNS);
  }

  // Measure once the display font has landed: while it is still loading the
  // glyph boxes would be wrong, so wait for fonts.ready instead of building twice.
  if (document.fonts && document.fonts.status === 'loading' && document.fonts.ready) {
    document.fonts.ready.then(() => safe('maggots', build), () => safe('maggots', build));
  } else {
    build();
  }
  /* The crawl is laid out against the rendered glyph boxes, so it only has to
     be rebuilt when the stage actually changed width — not on every resize tick. */
  let rt = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (reducedMotion.matches) return;
      if (Math.abs(stage.getBoundingClientRect().width - builtWidth) <= 40) return;
      build();
    }, 400);
  }, { passive: true });

  // SMIL keeps ticking even offscreen — the shared hero observer pauses the
  // crawl whenever the cover leaves the viewport or the tab goes to the back.
  if (typeof svg.pauseAnimations === 'function') {
    let heroVisible = true;
    const syncPlaying = () => {
      if (pageHidden.value || !heroVisible) svg.pauseAnimations();
      else svg.unpauseAnimations();
    };
    onHeroVisibility((isVisible) => { heroVisible = isVisible; syncPlaying(); });
    onPageVisibility(syncPlaying);
  }
}

/* ────────────────────────────────────────────────────────────────
   8. Sequence Book — a 3D reliquary tome whose pages turn themselves
   ──────────────────────────────────────────────────────────────── */
const PAGE_SIGIL = `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
  <circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" stroke-width="1"/>
  <circle cx="32" cy="32" r="15" fill="none" stroke="currentColor" stroke-width=".7" stroke-dasharray="2 3"/>
  <path d="M32 6l4.5 21.5L58 32l-21.5 4.5L32 58l-4.5-21.5L6 32l21.5-4.5z" fill="none" stroke="currentColor" stroke-width="1"/>
  <path d="M32 12l3 17 17 3-17 3-3 17-3-17-17-3 17-3z" fill="currentColor" opacity=".5"/>
  <circle cx="32" cy="32" r="3.2" fill="currentColor"/>
</svg>`;

function initSequence() {
  const wrap = $('#sequence');
  if (!wrap) return;
  const list = $('.sequence-ladder', wrap);
  if (!list) return;
  const src = $$('.seq-item', list);
  if (!src.length) return;

  const rungs = src.map((btn) => ({
    num: ($('.seq-num', btn)?.textContent || '').trim(),
    name: ($('.seq-name', btn)?.textContent || '').trim(),
    motto: ($('.seq-motto', btn)?.textContent || '').trim(),
    slug: btn.dataset.sequence || '',
  }));
  const motifs = window.PHASE_MOTIFS || {};
  const total = rungs.length;
  const leafCount = Math.ceil((total + 1) / 2); // last leaf's back is the colophon
  const lastNum = rungs[total - 1].num;

  // Sanity slips a little further on every page: 0 on the first, 1 by the last.
  const madnessOf = (idx) => (total > 1 ? Math.min(1, idx / (total - 1)) : 0);
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rnd = (seed, i, n) => {
    const x = Math.sin(seed * 12.9898 + i * 78.233 + n * 37.719) * 43758.5453;
    return x - Math.floor(x);
  };

  // Letters of a word drift apart as the writer loses his grip.
  const madText = (text, mad, seed, amp) => {
    if (mad < .05) return esc(text); // early pages stay plain text (cheap)
    /* under ~1/6 madness a single glyph is off by less than a hair: word-level
       drift reads the same and skips a whole tier of per-letter nodes */
    const perGlyph = mad >= .16;
    return text.split(' ').map((word, wi) => {
    const wr = (rnd(seed, wi, 20) - .5) * amp.wordRot * mad;
    const wy = (rnd(seed, wi, 21) - .5) * amp.wordY * mad;
    /* one inline transform instead of four custom properties per element */
    const wordStyle = `transform:translateY(${wy.toFixed(1)}px) rotate(${wr.toFixed(2)}deg)`;
    if (!perGlyph) return `<span class="mad-word" style="${wordStyle}">${esc(word)}</span>`;
    const glyphs = Array.from(word).map((ch, i) => {
      const r = (rnd(seed, i + wi * 31, 1) - .5) * amp.rot * mad;
      const x = (rnd(seed, i + wi * 31, 2) - .5) * amp.x * mad;
      const y = (rnd(seed, i + wi * 31, 3) - .5) * amp.y * mad;
      const s = 1 + (rnd(seed, i + wi * 31, 4) - .5) * amp.scale * mad;
      const err = rnd(seed, i + wi * 31, 5) < amp.err * mad ? ' mad-glyph-err' : '';
      return `<span class="mad-glyph${err}" style="transform:translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${r.toFixed(2)}deg) scale(${s.toFixed(2)})">${esc(ch)}</span>`;
    }).join('');
    return `<span class="mad-word" style="${wordStyle}">${glyphs}</span>`;
    }).join(' ');
  };

  // Crimson pen-scratches creeping across the later leaves.
  const scrawl = (mad, seed) => {
    if (mad < .34) return '';
    const strokes = 2 + Math.round(mad * 3);
    const paths = [];
    for (let i = 0; i < strokes; i++) {
      let x = 12 + rnd(seed, i, 11) * 176;
      let y = 12 + rnd(seed, i, 12) * 176;
      const pts = [[x, y]];
      const steps = 4 + Math.round(mad * 4);
      for (let j = 0; j < steps; j++) {
        x += (rnd(seed, i * 10 + j, 13) - .5) * 58;
        y += (rnd(seed, i * 10 + j, 14) - .5) * 46;
        pts.push([x, y]);
      }
      paths.push(`<path d="M${pts.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join(' L')}"/>`);
    }
    return `<svg class="page-scrawl" viewBox="0 0 200 200" preserveAspectRatio="none" aria-hidden="true" focusable="false">${paths.join('')}</svg>`;
  };

  // Whispered names that soak into the parchment behind every page.
  /* The rows are flex-column + space-between, so twelve rows at 1.5x line
     height cover exactly the band eighteen single-spaced rows did: a third of
     the nodes and a third of the shaped text for the same ink texture. A row
     is nowrap behind overflow:hidden, so it only has to be wider than a page
     (plus the 11% nth-child shift) — four repetitions are plenty. */
  const WHISPER_LINE = 'Hornacis… Flegrea… Hornacis… Flegrea… Hornacis… Flegrea… Hornacis… Flegrea…';
  const whisperHTML = () => {
    let rows = '';
    for (let i = 0; i < 12; i++) rows += `<span>${WHISPER_LINE}</span>`;
    return `<span class="page-whisper" style="line-height:2.025em" aria-hidden="true">${rows}</span>`;
  };

  const faceHTML = (r, idx) => {
    const mad = madnessOf(idx);
    const nameAmp = { rot: 26, x: 8, y: 11, scale: .42, err: .34, wordRot: 9, wordY: 5 };
    const mottoAmp = { rot: 12, x: 3, y: 5, scale: .2, err: .22, wordRot: 5, wordY: 3 };
    const motif = motifs[r.slug] || '';
    return `
    <button class="seq-item" type="button" aria-expanded="false" aria-label="${esc(r.num)} — ${esc(r.name)}. ${esc(r.motto)}">
      ${whisperHTML()}
      ${motif ? `<span class="page-motif" aria-hidden="true">${motif}</span>` : ''}
      <span class="page-stains" aria-hidden="true"></span>
      ${scrawl(mad, idx * 13 + 5)}
      <span class="seq-num" aria-hidden="true">${r.num}</span>
      <span class="seq-name" aria-hidden="true">${madText(r.name, mad, idx * 7 + 3, nameAmp)}</span>
      <span class="page-rule" aria-hidden="true"></span>
      <span class="seq-motto" aria-hidden="true">${madText(r.motto, mad, idx * 11 + 9, mottoAmp)}</span>
      <span class="page-folio" aria-hidden="true">— ${r.num} —</span>
    </button>`;
  };

  const colophonHTML = (mad) => `
    <button class="seq-item seq-colophon" type="button" aria-expanded="false" aria-label="Finis. Above the gray fog.">
      ${whisperHTML()}
      <span class="page-stains" aria-hidden="true"></span>
      ${scrawl(mad, 97)}
      <span class="colophon-sigil" aria-hidden="true">${PAGE_SIGIL}</span>
      <span class="colophon-word" aria-hidden="true">FINIS</span>
      <span class="page-rule" aria-hidden="true"></span>
      <span class="colophon-note" aria-hidden="true">ABOVE THE GRAY FOG</span>
    </button>`;

  const scene = document.createElement('div');
  scene.className = 'book-scene';
  scene.innerHTML = `
    <div class="book-halo" aria-hidden="true"></div>
    <div class="book" id="seqBook">
      <div class="book-cover" aria-hidden="true"></div>
      <div class="book-page book-page-right" aria-hidden="true"></div>
      <div class="book-page book-page-left">
        <div class="page-face">
          ${whisperHTML()}
          <span class="page-sigil big" aria-hidden="true">${PAGE_SIGIL}</span>
          <span class="page-kicker">THE RELIQUARY OF</span>
          <span class="page-title">THE SEQUENCE</span>
          <span class="page-rule" aria-hidden="true"></span>
          <span class="page-sub">Eleven rungs between mud and fog</span>
          <span class="page-hint" aria-hidden="true">the pages turn themselves</span>
        </div>
      </div>
      <ol class="book-leaves" aria-label="Pages of the Sequence Book"></ol>
      <div class="book-gutter" aria-hidden="true"></div>
    </div>`;

  const leavesEl = $('.book-leaves', scene);
  const leaves = [];

  // Swap the flat list for the book, keeping the controls that follow it.
  list.remove();
  wrap.insertBefore(scene, wrap.querySelector('.book-controls'));

  const count = $('#book-count');
  const prevBtn = $('[data-book="prev"]', wrap);
  const nextBtn = $('[data-book="next"]', wrap);
  const HOLD = 2800;       // ms a spread rests before the next page turns
  const RIFFLE_MS = 240;   // ms one leaf takes to swing back during the riffle
  const RESET_GAP = 300;   // ms between riffled leaves — one leaf in flight, never a pile
  const CHUNK = 2;         // leaves built per task so the build is never one long block

  let t = 0;               // number of leaves turned
  let built = 0;           // leaves currently in the DOM
  let timer = 0;
  let paused = false;
  let inView = true;
  let resetting = false;
  let riffle = false;

  /* Only the two pages facing the reader are interactive; each page keeps
     its last state so a turn touches just the buttons that changed. */
  function setPageActive(leaf, key, btn, on_) {
    if (!btn || leaf[key] === on_) return;
    leaf[key] = on_;
    btn.tabIndex = on_ ? 0 : -1;
    btn.classList.toggle('is-active', on_);
    btn.setAttribute('aria-expanded', on_ ? 'true' : 'false');
    if (on_) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
  }

  function render() {
    leaves.forEach((leaf, k) => {
      const turned = k < t;
      if (leaf.turned !== turned) {
        leaf.turned = turned;
        leaf.el.classList.toggle('is-turned', turned);
      }
      setPageActive(leaf, 'frontOn', leaf.front, k === t);          // open right-hand page
      setPageActive(leaf, 'backOn', leaf.back, turned && k === t - 1); // open left-hand page
    });
    if (count) {
      const label = t >= leafCount ? 'FINIS' : rungs[Math.min(t * 2, total - 1)].num;
      const text = `${label} / ${lastNum}`;
      if (count.textContent !== text) count.textContent = text;
    }
  }

  function turnNext() {
    if (t >= leafCount) return false;
    t += 1; render(); return true;
  }
  function turnPrev() {
    if (t <= 0) return false;
    t -= 1; render(); return true;
  }

  /* The stylesheet flip is a full second long, so riffling the deck back at
     the end used to leave five leaves mid-3D-transform at once — a pile of
     preserve-3d layers to rasterize every frame. During the riffle each leaf
     gets a short inline duration and they go one at a time; the inline value
     is dropped again the moment the deck is closed. */
  function setRiffle(on_) {
    if (riffle === on_) return;
    riffle = on_;
    leaves.forEach((leaf) => { leaf.el.style.transitionDuration = on_ ? RIFFLE_MS + 'ms' : ''; });
  }

  function riffleBack() {
    if (t <= 0) { resetting = false; setRiffle(false); schedule(600); return; }
    setRiffle(true);
    turnPrev();
    timer = setTimeout(riffleBack, RESET_GAP);
  }

  function schedule(delay = HOLD) {
    clearTimeout(timer);
    timer = setTimeout(tick, delay);
  }

  function tick() {
    timer = 0;
    if (resetting) { riffleBack(); return; }
    /* offscreen, hidden, motionless or still building: park until woken */
    if (pageHidden.value || !inView || reducedMotion.matches || built < leafCount) return;
    if (paused) { schedule(1200); return; }
    if (t < leafCount) {
      turnNext();
      schedule(HOLD);
    } else {
      resetting = true;
      riffleBack();
    }
  }

  function manual(fn) {
    resetting = false;
    setRiffle(false);
    clearTimeout(timer);
    fn();
    schedule(HOLD);
  }

  function buildLeaf(k) {
    const frontIdx = 2 * k;
    const backIdx = 2 * k + 1;
    const front = rungs[frontIdx] || rungs[total - 1];
    const back = rungs[backIdx];
    const li = document.createElement('li');
    li.className = 'book-leaf';
    li.style.setProperty('--i', k);
    li.innerHTML =
      `<div class="leaf-face leaf-front" style="--mad:${madnessOf(frontIdx).toFixed(3)}">${faceHTML(front, frontIdx)}</div>` +
      `<div class="leaf-face leaf-back" style="--mad:${back ? madnessOf(backIdx).toFixed(3) : 1}">${back ? faceHTML(back, backIdx) : colophonHTML(1)}</div>`;
    leavesEl.appendChild(li);
    const leaf = {
      el: li,
      front: $('.seq-item', $('.leaf-front', li)),
      back: $('.seq-item', $('.leaf-back', li)),
      turned: false,
    };
    leaves.push(leaf);
    // Click a page: right-hand page turns forward, left-hand page turns back.
    on(leaf.front, 'click', () => {
      if (k === t) manual(turnNext);
    });
    on(leaf.back, 'click', () => {
      if (k === t - 1) manual(turnPrev);
    });
  }

  /* The cover and the first spread land synchronously; the rest of the tome is
     parsed two leaves at a time on idle callbacks, so no single task carries
     the whole book's parse + style + layout, and the pages are all there long
     before a reader arriving at the section can see the spread. */
  function buildMore() {
    const end = Math.min(built + CHUNK, leafCount);
    for (; built < end; built++) buildLeaf(built);
    render();
    if (built < leafCount) { idle(buildMore, 400); return; }
    if (inView && !pageHidden.value && !paused && !reducedMotion.matches) schedule(1600);
  }

  on(prevBtn, 'click', () => manual(turnPrev));
  on(nextBtn, 'click', () => manual(turnNext));

  on(wrap, 'keydown', (e) => {
    const dir = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1
              : (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    manual(() => (dir > 0 ? turnNext() : turnPrev()));
  });

  // The book rests while a reader is looking closely at it.
  scene.addEventListener('pointerenter', () => { paused = true; clearTimeout(timer); });
  scene.addEventListener('pointerleave', () => { paused = false; schedule(1200); });
  scene.addEventListener('focusin', () => { paused = true; clearTimeout(timer); });
  scene.addEventListener('focusout', (e) => {
    if (!scene.contains(e.relatedTarget)) { paused = false; schedule(1200); }
  });

  // Idle animations (float, halo pulse) and the auto-flip only run while the
  // book is on screen; 160px of margin wakes it just before it comes into view.
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      inView = entries[0].isIntersecting;
      scene.classList.toggle('is-live', inView);
      if (!inView) { clearTimeout(timer); timer = 0; return; }
      if (built >= leafCount && !paused && !pageHidden.value) schedule(900);
    }, { threshold: 0.02, rootMargin: '160px' });
    io.observe(scene);
  } else {
    scene.classList.add('is-live');
  }

  // Don't flip pages in a tab nobody is looking at.
  onPageVisibility((hidden) => {
    if (hidden) { clearTimeout(timer); timer = 0; }
    else if (inView && !paused && built >= leafCount) schedule(900);
  });

  render();
  buildMore();
}

/* ────────────────────────────────────────────────────────────────
   9. Tarot Club — 3D flip (hover/focus via CSS, click pins it)
   ──────────────────────────────────────────────────────────────── */
function initTarot() {
  const cards = $$('.tarot-card');
  if (!cards.length) return;

  const art = window.TAROT_ART || {};
  cards.forEach((card) => {
    const slot = $('.tarot-art', card);
    const svg = art[card.dataset.tarotId];
    if (slot && svg) slot.innerHTML = svg;
  });

  function setFlipped(target, flipped) {
    if (!target) return;
    target.classList.toggle('is-flipped', flipped);
    target.setAttribute('aria-pressed', flipped ? 'true' : 'false');
  }

  cards.forEach((card) => {
    card.addEventListener('click', () => {
      const next = !card.classList.contains('is-flipped');
      cards.forEach((other) => { if (other !== card) setFlipped(other, false); });
      setFlipped(card, next);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    cards.forEach((card) => setFlipped(card, false));
  });
}

/* ────────────────────────────────────────────────────────────────
   10. GitHub signal — live numbers, repositories, cached fallback
   ──────────────────────────────────────────────────────────────── */
const GH_USER = 'Atlas-BES';
const GH_CACHE_KEY = 'atlas-gh-cache-v1';

const FALLBACK_REPOS = [
  {
    name: 'atlas-portfolio',
    description: 'Portfolio site with a fog board, live GitHub stats, and video links.',
    language: 'HTML',
    stargazers_count: 3,
    forks_count: 1,
    html_url: 'https://github.com/Atlas-BES'
  },
  {
    name: 'diy-builds',
    description: 'Weekend builds, workbench notes, and photos.',
    language: 'Python',
    stargazers_count: 1,
    forks_count: 0,
    html_url: 'https://github.com/Atlas-BES'
  },
  {
    name: 'creative-design',
    description: 'Monochrome palettes, dither, and negative space.',
    language: 'CSS',
    stargazers_count: 2,
    forks_count: 0,
    html_url: 'https://github.com/Atlas-BES'
  }
];

const DEFAULT_STATS = { repos: null, commits: null, stars: null, followers: null };

function fmtNum(n) {
  if (n == null || n === '' || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('en-US');
}

function pulseStats() {
  const cards = $$('.stat');
  if (!cards.length) return;
  cards.forEach((card) => card.classList.remove('pulse'));
  /* restart the animation on a fresh frame — one reflow for all cards */
  void document.body.offsetWidth;
  cards.forEach((card) => card.classList.add('pulse'));
}

function applyStats(stats) {
  const s = Object.assign({}, DEFAULT_STATS, stats || {});
  let changed = false;

  const set = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    const text = fmtNum(val);
    if (el.textContent !== text) changed = true;
    el.textContent = text;
    if (typeof val === 'number' && !Number.isNaN(val)) el.dataset.count = String(val);
  };
  /* hero id strip */
  set('m-repos', s.repos); set('m-repos-2', s.repos);
  set('m-stars', s.stars); set('m-stars-2', s.stars);
  set('m-followers', s.followers); set('m-followers-2', s.followers);
  /* ledger cards */
  set('s-repos', s.repos);
  set('s-commits', s.commits);
  set('s-stars', s.stars);
  set('s-followers', s.followers);

  if (changed && !reducedMotion.matches && !isLowPower()) pulseStats();
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const SVG_STAR = '<svg class="svg-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1 7.5 4.2 11 4.7 8.6 7l.6 3.4L6 8.8 2.8 10.4 3.4 7 1 4.7l3.5-.5z" fill="currentColor"/></svg>';
const SVG_FORK = '<svg class="svg-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 2v2.2c0 .9.7 1.6 1.6 1.6h2.8c.9 0 1.6-.7 1.6-1.6V2M6 5.8V11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>';
const SVG_LINK = '<svg class="svg-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 10 10 2M4 2h6v6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/></svg>';

function renderRepos(repos) {
  const grid = $('#proj-grid');
  if (!grid) return;
  const list = (Array.isArray(repos) && repos.length ? repos : FALLBACK_REPOS).slice(0, 3);
  grid.innerHTML = '';
  list.forEach((repo, i) => {
    const name = repo && repo.name ? String(repo.name) : 'repository';
    const letter = (name.match(/[a-z0-9]/i) || ['A'])[0].toUpperCase();
    const desc = repo && repo.description ? String(repo.description) : 'No description provided.';
    const stars = Number((repo && repo.stargazers_count) || 0);
    const forks = Number((repo && repo.forks_count) || 0);
    const lang = (repo && repo.language) || '—';
    const url = (repo && repo.html_url) || ('https://github.com/' + GH_USER);

    const a = document.createElement('a');
    a.className = 'proj panel spot reveal';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('data-tilt', '');
    a.style.setProperty('--rd', (i * 70) + 'ms');
    a.innerHTML =
      '<div class="proj-top">' +
        '<span class="proj-icon" aria-hidden="true">' + escapeHtml(letter) + '</span>' +
        '<span class="proj-stars" aria-label="' + escapeHtml(stars) + ' stars">' + SVG_STAR + ' ' + escapeHtml(stars) + '</span>' +
      '</div>' +
      '<h3>' + escapeHtml(name) + '</h3>' +
      '<p>' + escapeHtml(desc) + '</p>' +
      '<div class="proj-meta">' +
        '<span class="pill"><i class="lang-dot" aria-hidden="true"></i>' + escapeHtml(lang) + '</span>' +
        '<span class="pill">' + SVG_FORK + ' ' + escapeHtml(forks) + ' forks</span>' +
      '</div>' +
      '<span class="proj-link">OPEN ON GITHUB ' + SVG_LINK + '</span>';
    grid.appendChild(a);
    observeReveal(a);
  });
}

function setArchiveNote(mode) {
  const note = $('#archive-note');
  if (!note) return;
  const link = '<a href="https://github.com/' + GH_USER + '" target="_blank" rel="noopener">open GitHub ↗</a>';
  if (mode === 'live') {
    note.hidden = false;
    note.classList.add('live');
    note.innerHTML = '● Live from GitHub · ' + link;
  } else if (mode === 'offline') {
    note.hidden = false;
    note.classList.remove('live');
    note.innerHTML = '○ Offline archive — showing cached defaults · ' + link;
  } else if (mode === 'syncing') {
    note.hidden = false;
    note.classList.add('live');
    note.textContent = '○ Syncing with GitHub…';
  }
}

function readGhCache() {
  try {
    const raw = localStorage.getItem(GH_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    return data;
  } catch (_) { return null; }
}
function writeGhCache(data) {
  try {
    localStorage.setItem(GH_CACHE_KEY, JSON.stringify(Object.assign({ ts: Date.now() }, data)));
  } catch (_) {}
}

async function fetchJson(url, timeoutMs = 7000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function initGitHub() {
  /* pages without the ledger (chess.html) have nothing to fetch */
  if (!document.getElementById('proj-grid') || !document.getElementById('s-repos')) return;
  const cached = readGhCache();
  if (cached && cached.stats) applyStats(cached.stats);
  if (cached && Array.isArray(cached.repos) && cached.repos.length) {
    renderRepos(cached.repos);
  } else {
    renderRepos(FALLBACK_REPOS);
  }
  setArchiveNote('syncing');

  const results = await Promise.allSettled([
    fetchJson('https://api.github.com/users/' + GH_USER),
    fetchJson('https://api.github.com/users/' + GH_USER + '/repos?per_page=100&sort=updated'),
    fetchJson('https://api.github.com/users/' + GH_USER + '/events/public?per_page=100')
  ]);
  const [userRes, reposRes, eventsRes] = results;

  const user = userRes.status === 'fulfilled' ? userRes.value : null;
  const repos = reposRes.status === 'fulfilled' && Array.isArray(reposRes.value) ? reposRes.value : null;
  const events = eventsRes.status === 'fulfilled' && Array.isArray(eventsRes.value) ? eventsRes.value : null;

  if (!user && !repos && !events) {
    setArchiveNote('offline');
    return;
  }

  const stats = Object.assign({}, DEFAULT_STATS);
  if (cached && cached.stats) Object.assign(stats, cached.stats);

  if (user) {
    stats.repos = typeof user.public_repos === 'number' ? user.public_repos : stats.repos;
    stats.followers = typeof user.followers === 'number' ? user.followers : stats.followers;
  }
  if (repos) {
    stats.stars = repos.reduce((sum, r) => sum + (Number(r && r.stargazers_count) || 0), 0);
  }
  if (events) {
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    let commits = 0;
    for (const ev of events) {
      if (!ev || ev.type !== 'PushEvent') continue;
      const when = Date.parse(ev.created_at || 0);
      if (Number.isFinite(when) && when < cutoff) continue;
      const n = ev.payload && (typeof ev.payload.size === 'number'
        ? ev.payload.size
        : Array.isArray(ev.payload.commits) ? ev.payload.commits.length : 0);
      commits += Number(n) || 0;
    }
    stats.commits = commits;
  }

  applyStats(stats);

  let shownRepos = cached && Array.isArray(cached.repos) ? cached.repos : FALLBACK_REPOS;
  if (repos) {
    const sorted = repos
      .filter((r) => r && !r.fork)
      .sort((a, b) => {
        const pa = Date.parse(a.pushed_at || 0) || 0;
        const pb = Date.parse(b.pushed_at || 0) || 0;
        return pb - pa;
      });
    const pick = (sorted.length ? sorted : repos).slice(0, 3);
    shownRepos = pick;
    renderRepos(shownRepos);
  }
  setArchiveNote(repos || user ? 'live' : 'offline');
  writeGhCache({ stats, repos: shownRepos });
}

/* ────────────────────────────────────────────────────────────────
   11. Small chrome — footer year, intro curtain cleanup
   ──────────────────────────────────────────────────────────────── */
function initChrome() {
  const year = $('#year');
  if (year) year.textContent = String(new Date().getFullYear());

  const intro = $('#intro');
  if (intro) {
    if (reducedMotion.matches) {
      intro.hidden = true;
    } else {
      setTimeout(() => { intro.hidden = true; }, 1600);
    }
  }
}

/* ────────────────────────────────────────────────────────────────
   12. Lazy init — the Sequence Book and the Tarot Club build their
   heavy DOM only once they are about to enter the viewport. Until then
   the flat ladder and the plain cards stay on screen, fully readable.
   ──────────────────────────────────────────────────────────────── */
const lazyTasks = [];

function whenNear(host, start, rootMargin = '400px') {
  if (!host) return;
  lazyTasks.push({ host, start });
  if (!('IntersectionObserver' in window)) { start(); return; }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    io.disconnect();
    start();
  }, { rootMargin });
  io.observe(host);
}

/* An in-page jump can land on a deferred feature before its observer has
   fired: start everything the destination contains so the scroll arrives
   at the finished widget, not the flat fallback. */
function startAnchored(hash) {
  const id = String(hash || '').replace(/^#/, '');
  if (!id) return;
  const dest = document.getElementById(id);
  if (!dest) return;
  lazyTasks.forEach((task) => {
    if (task.host === dest || task.host.contains(dest) || dest.contains(task.host)) task.start();
  });
}

let sequenceStarted = false;
function startSequence() {
  if (sequenceStarted) return;
  sequenceStarted = true;
  ensureArt().then(() => safe('sequence', initSequence));
}

let tarotStarted = false;
function startTarot() {
  if (tarotStarted) return;
  tarotStarted = true;
  ensureArt().then(() => safe('tarot', initTarot));
}

function initLazy() {
  whenNear(document.getElementById('sequence'), startSequence);

  const firstCard = $('.tarot-card');
  const tarotHost = (firstCard && firstCard.closest('section')) || $('.tarot-grid') || firstCard;
  whenNear(tarotHost, startTarot);

  window.addEventListener('hashchange', () => startAnchored(location.hash));
  document.addEventListener('click', (e) => {
    const link = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
    if (link) startAnchored(link.getAttribute('href'));
  });
  startAnchored(location.hash);
}

/* ────────────────────────────────────────────────────────────────
   13. Boot — every step is isolated so one failure never blocks the rest
   ──────────────────────────────────────────────────────────────── */
function safe(name, fn) {
  try { fn(); } catch (err) { console.error('[atlas] ' + name + ' failed', err); }
}

function boot() {
  /* chess.html owns its theme (chess.js binds #themeToggle); applying app.js's
     as well would double-bind the toggle. */
  if (!document.body.classList.contains('ch-body')) safe('theme', initTheme);
  safe('nav', initNav);
  safe('scroll', initScrollChrome);
  safe('reveal', initReveal);
  safe('lamp', initLamp);
  safe('orbit', initOrbit);
  safe('heroOff', initHeroOff);
  safe('spotlight', initSpotlight);
  safe('lazy', initLazy);
  safe('chrome', initChrome);
  /* The crawling maggots and the GitHub ledger are not on the first paint's
     critical path: they ride an idle callback so their DOM (a score of SMIL
     runs, three repo cards) never lands on the initial style + layout pass. */
  idle(() => safe('maggots', initMaggots), 900);
  idle(() => {
    const github = () => {
      initGitHub().catch((err) => {
        console.error('GitHub signal failed', err);
        setArchiveNote('offline');
      });
    };
    safe('github', github);
  }, 1500);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
