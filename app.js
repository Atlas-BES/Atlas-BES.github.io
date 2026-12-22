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

  function update() {
    ticking = false;
    const ratio = clamp(window.scrollY / maxScroll, 0, 1);
    if (bar) bar.style.width = (ratio * 100).toFixed(2) + '%';
    if (toTop) toTop.classList.toggle('show', window.scrollY > 460);
    if (nav) nav.classList.toggle('scrolled', window.scrollY > 24);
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
  let lastMove = 0;
  let idle = false;

  function frame() {
    if (document.hidden) { idle = true; return; }
    x += (tx - x) * 0.08;
    y += (ty - y) * 0.08;
    lamp.style.transform = 'translate3d(' + (x - 280).toFixed(1) + 'px,' + (y - 280).toFixed(1) + 'px,0)';
    if (Math.abs(tx - x) + Math.abs(ty - y) > 0.5 || Date.now() - lastMove < 1500) {
      requestAnimationFrame(frame);
    } else {
      idle = true;
    }
  }
  frame();

  window.addEventListener('pointermove', (e) => {
    tx = e.clientX;
    ty = e.clientY;
    lastMove = Date.now();
    if (idle) { idle = false; requestAnimationFrame(frame); }
  }, { passive: true });
}

/* ────────────────────────────────────────────────────────────────
   6. Orbit tagline — text circles the wordmark on an ellipse
   ──────────────────────────────────────────────────────────────── */
function initOrbit() {
  const tp = document.getElementById('orbitTextPath');
  if (!tp) return;
  tp.setAttribute('startOffset', '0%');
  if (reducedMotion.matches || isLowPower()) return;

  const hero = document.getElementById('hero');
  let visible = true;
  let raf = 0;
  let offset = 0;          /* percent of the loop */
  const speed = 1.7;       /* percent per second */
  const minDt = 1 / 20;    /* startOffset re-lays out SVG text: 20fps is plenty */
  let last = 0;

  function tick(now) {
    raf = 0;
    if (document.hidden || !visible || reducedMotion.matches || isLowPower()) { last = 0; return; }
    if (!last) last = now;
    const dt = Math.min((now - last) / 1000, 0.05);
    if (dt >= minDt) {
      last = now;
      offset = (offset + dt * speed) % 100;
      tp.setAttribute('startOffset', offset.toFixed(2) + '%');
    }
    raf = requestAnimationFrame(tick);
  }

  function sync() {
    if (raf || document.hidden || !visible || reducedMotion.matches || isLowPower()) return;
    last = 0;
    raf = requestAnimationFrame(tick);
  }

  if (hero && 'IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      visible = entries[0].isIntersecting;
      if (visible) sync();
    }, { rootMargin: '80px' }).observe(hero);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
    } else {
      sync();
    }
  });
  if (typeof reducedMotion.addEventListener === 'function') {
    reducedMotion.addEventListener('change', () => {
      if (reducedMotion.matches) {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
      } else {
        sync();
      }
    });
  }
  sync();
}

/* ────────────────────────────────────────────────────────────────
   7. Spotlight — pointer position feeds --mx/--my on .spot panels
   ──────────────────────────────────────────────────────────────── */
function initSpotlight() {
  if (reducedMotion.matches || isLowPower()) return;
  if (!window.matchMedia || !window.matchMedia('(pointer: fine)').matches) return;

  let pending = null;
  let raf = 0;
  let lastEl = null;
  let lastRect = null;
  let rectDirty = true;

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
    el.style.setProperty('--mx', (((cx - r.left) / r.width) * 100).toFixed(1) + '%');
    el.style.setProperty('--my', (((cy - r.top) / r.height) * 100).toFixed(1) + '%');
  }

  document.addEventListener('pointermove', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('.spot') : null;
    if (!el) return;
    pending = { el, cx: e.clientX, cy: e.clientY };
    if (!raf) raf = requestAnimationFrame(flush);
  }, { passive: true });
}

/* ────────────────────────────────────────────────────────────────
   8. Sequence Ladder — hover via CSS, tap/click pins a rung open
   ──────────────────────────────────────────────────────────────── */
function initSequence() {
  const items = $$('.seq-item');
  if (!items.length) return;

  function setActive(target) {
    items.forEach((item) => {
      const on_ = item === target;
      item.classList.toggle('is-active', on_);
      item.setAttribute('aria-expanded', on_ ? 'true' : 'false');
    });
  }

  items.forEach((item) => {
    item.setAttribute('aria-expanded', item.classList.contains('is-active') ? 'true' : 'false');
    item.addEventListener('click', () => {
      setActive(item.classList.contains('is-active') ? null : item);
    });
  });
}

/* ────────────────────────────────────────────────────────────────
   9. Tarot Club — 3D flip (hover/focus via CSS, click pins it)
   ──────────────────────────────────────────────────────────────── */
function initTarot() {
  const cards = $$('.tarot-card');
  if (!cards.length) return;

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
      setTimeout(() => { intro.hidden = true; }, 3200);
    }
  }
}

/* ────────────────────────────────────────────────────────────────
   12. Boot — every step is isolated so one failure never blocks the rest
   ──────────────────────────────────────────────────────────────── */
function safe(name, fn) {
  try { fn(); } catch (err) { console.error('[atlas] ' + name + ' failed', err); }
}

function boot() {
  safe('theme', initTheme);
  safe('nav', initNav);
  safe('scroll', initScrollChrome);
  safe('reveal', initReveal);
  safe('lamp', initLamp);
  safe('orbit', initOrbit);
  safe('spotlight', initSpotlight);
  safe('sequence', initSequence);
  safe('tarot', initTarot);
  safe('chrome', initChrome);
  try {
    initGitHub().catch((err) => {
      console.error('GitHub signal failed', err);
      setArchiveNote('offline');
    });
  } catch (err) {
    console.error('GitHub signal failed', err);
    setArchiveNote('offline');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
