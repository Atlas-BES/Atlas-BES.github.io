/* ══════════════════════════════════════════════════════════════════
   ATLAS — Gray Fog Edition
   Vanilla JS: animated dither fog, live GitHub signal, full chess
   engine with five icon sets, three board views and an adjustable CPU.
   ══════════════════════════════════════════════════════════════════ */
'use strict';

document.documentElement.classList.add('js');

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ────────────────────────────────────────────────────────────────
   1. Theme + scroll chrome
   ──────────────────────────────────────────────────────────────── */
const THEME_KEY = 'atlas-theme-v1';

function applyTheme(theme, persist = true) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  const btn = $('#themeToggle');
  if (btn) {
    btn.setAttribute('aria-label', dark ? 'Switch to paper fog theme' : 'Switch to void fog theme');
    btn.title = dark ? 'Switch to paper theme' : 'Switch to void theme';
  }
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#070707' : '#cfcfcf');
  if (persist) {
    try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (_) {}
  }
  if (typeof redrawBoard === 'function') redrawBoard();
}

function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch (_) {}
  if (saved !== 'dark' && saved !== 'light') {
    saved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  applyTheme(saved, false);
  const btn = $('#themeToggle');
  if (btn) btn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });
}

function initScrollChrome() {
  const bar = $('#pbar');
  const toTop = $('#totop');
  let ticking = false;

  function update() {
    ticking = false;
    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    const ratio = clamp(window.scrollY / max, 0, 1);
    if (bar) bar.style.width = (ratio * 100).toFixed(2) + '%';
    if (toTop) toTop.classList.toggle('show', window.scrollY > 420);
  }
  function request() {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request);
  update();

  if (toTop) toTop.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  });
}

/* ────────────────────────────────────────────────────────────────
   2. Scroll reveal
   ──────────────────────────────────────────────────────────────── */
let revealObserver = null;
function initReveal() {
  const els = $$('.reveal');
  if (!('IntersectionObserver' in window) || reducedMotion.matches) {
    els.forEach(el => el.classList.add('in'));
    return;
  }
  revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });
  els.forEach(el => revealObserver.observe(el));
}
function observeReveal(el) {
  if (!revealObserver) { el.classList.add('in'); return; }
  revealObserver.observe(el);
}

/* ────────────────────────────────────────────────────────────────
   3. Lamp — soft-light glow that follows the pointer (original backdrop)
   ──────────────────────────────────────────────────────────────── */
function initLamp() {
  var lamp = document.getElementById('lamp');
  if (lamp && window.matchMedia && matchMedia('(pointer:fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.documentElement.classList.contains('low-power')) {
    var tx = innerWidth / 2, ty = 200, x = tx, y = ty, lastMv = 0, idle = false;
    (function f() {
      x += (tx - x) * .08;
      y += (ty - y) * .08;
      lamp.style.transform = 'translate3d(' + (x - 280) + 'px,' + (y - 280) + 'px,0)';
      if (Math.abs(tx - x) + Math.abs(ty - y) > .5 || Date.now() - lastMv < 1500) requestAnimationFrame(f);
      else idle = true;
    })();
    addEventListener('mousemove', function (e) {
      tx = e.clientX; ty = e.clientY; lastMv = Date.now();
      if (idle) { idle = false; requestAnimationFrame(f); }
    }, { passive: true });
  } else if (lamp) {
    lamp.style.display = 'none';
  }
}

/* ────────────────────────────────────────────────────────────────
   3b. Orbit tagline — tagline circles ATLAS on an elliptical ring
   ──────────────────────────────────────────────────────────────── */
function initOrbit() {
  var tp = document.getElementById('orbitTextPath');
  if (!tp) return;
  if (reducedMotion.matches) {
    tp.setAttribute('startOffset', '2%');
    return;
  }
  var hero = document.getElementById('hero');
  var visible = true;
  if (hero && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting;
    }, { rootMargin: '80px' }).observe(hero);
  }
  var offset = 2;          /* percent of loop */
  var speed = 2.1;         /* percent per second */
  var last = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    if (document.hidden || !visible) { last = 0; return; }
    if (!last) last = now;
    var dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    offset = (offset + dt * speed) % 100;
    tp.setAttribute('startOffset', offset.toFixed(3) + '%');
  }
  requestAnimationFrame(tick);
}

/* ────────────────────────────────────────────────────────────────
   4. GitHub signal — live numbers, repositories, cached fallback
   ──────────────────────────────────────────────────────────────── */
const GH_USER = 'Atlas-BES';
const GH_CACHE_KEY = 'atlas-gh-cache-v1';
const CHESS_PREFS_KEY = 'atlas-chess-v1';

const FALLBACK_REPOS = [
  {
    name: 'atlas-portfolio',
    description: 'Portfolio site with embedded chess, live GitHub stats, and video links.',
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
  if (n == null || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('en-US');
}

function applyStats(stats) {
  const s = Object.assign({}, DEFAULT_STATS, stats || {});
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = fmtNum(val);
  };
  set('m-repos', s.repos); set('m-repos-2', s.repos);
  set('m-stars', s.stars); set('m-stars-2', s.stars);
  set('m-followers', s.followers); set('m-followers-2', s.followers);
  set('s-repos', s.repos);
  set('s-commits', s.commits);
  set('s-stars', s.stars);
  set('s-followers', s.followers);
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
    const name = repo.name || 'repository';
    const letter = (name.match(/[a-z0-9]/i) || ['A'])[0].toUpperCase();
    const desc = repo.description || 'No description provided.';
    const stars = Number(repo.stargazers_count || 0);
    const forks = Number(repo.forks_count || 0);
    const lang = repo.language || '—';
    const url = repo.html_url || 'https://github.com/' + GH_USER;
    const a = document.createElement('a');
    a.className = 'proj reveal';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.style.transitionDelay = (i * 60) + 'ms';
    a.innerHTML =
      '<div class="proj-top">' +
        '<span class="proj-icon" aria-hidden="true">' + escapeHtml(letter) + '</span>' +
        '<span class="proj-stars" aria-label="' + stars + ' stars">' + SVG_STAR + ' ' + escapeHtml(stars) + '</span>' +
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
  if (mode === 'live') {
    note.hidden = false;
    note.classList.add('live');
    note.innerHTML = '● Live from GitHub · <a href="https://github.com/' + GH_USER + '" target="_blank" rel="noopener">open GitHub ↗</a>';
  } else if (mode === 'offline') {
    note.hidden = false;
    note.classList.remove('live');
    note.innerHTML = '○ Offline archive — showing cached defaults · <a href="https://github.com/' + GH_USER + '" target="_blank" rel="noopener">open GitHub ↗</a>';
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
  try { localStorage.setItem(GH_CACHE_KEY, JSON.stringify(Object.assign({ ts: Date.now() }, data))); } catch (_) {}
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

  const [userRes, reposRes, eventsRes] = await Promise.allSettled([
    fetchJson('https://api.github.com/users/' + GH_USER),
    fetchJson('https://api.github.com/users/' + GH_USER + '/repos?per_page=100&sort=updated'),
    fetchJson('https://api.github.com/users/' + GH_USER + '/events/public?per_page=100')
  ]);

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
    stats.stars = repos.reduce((sum, r) => sum + (Number(r.stargazers_count) || 0), 0);
  }
  if (events) {
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    let commits = 0;
    for (const ev of events) {
      if (ev.type !== 'PushEvent') continue;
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
      .filter(r => r && !r.fork)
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
   5. Chess engine — full rules, legal-move generation, search
   ──────────────────────────────────────────────────────────────── */
const FILES = 'abcdefgh';
const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME = { p: 'PAWN', n: 'KNIGHT', b: 'BISHOP', r: 'ROOK', q: 'QUEEN', k: 'KING' };
const GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const MATE_SCORE = 100000;

function squareName(r, c) { return FILES[c] + (8 - r); }
function otherColor(color) { return color === 'w' ? 'b' : 'w'; }
function inside(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }

function newChessState() {
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  for (let c = 0; c < 8; c++) {
    board[0][c] = { t: back[c], c: 'b' };
    board[1][c] = { t: 'p', c: 'b' };
    board[6][c] = { t: 'p', c: 'w' };
    board[7][c] = { t: back[c], c: 'w' };
  }
  return {
    board,
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    ep: null,
    halfmove: 0,
    fullmove: 1
  };
}

function findKing(board, color) {
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = board[r][c];
    if (p && p.c === color && p.t === 'k') return [r, c];
  }
  return null;
}

function isAttacked(board, r, c, by) {
  // pawns
  const pr = by === 'w' ? r + 1 : r - 1;
  if (inside(pr, c - 1)) {
    const p = board[pr][c - 1];
    if (p && p.c === by && p.t === 'p') return true;
  }
  if (inside(pr, c + 1)) {
    const p = board[pr][c + 1];
    if (p && p.c === by && p.t === 'p') return true;
  }
  // knights
  const kn = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
  for (const [dr, dc] of kn) {
    const rr = r + dr, cc = c + dc;
    if (!inside(rr, cc)) continue;
    const p = board[rr][cc];
    if (p && p.c === by && p.t === 'n') return true;
  }
  // king
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const rr = r + dr, cc = c + dc;
    if (!inside(rr, cc)) continue;
    const p = board[rr][cc];
    if (p && p.c === by && p.t === 'k') return true;
  }
  // rook / queen rays
  const orth = [[1,0],[-1,0],[0,1],[0,-1]];
  for (const [dr, dc] of orth) {
    let rr = r + dr, cc = c + dc;
    while (inside(rr, cc)) {
      const p = board[rr][cc];
      if (p) {
        if (p.c === by && (p.t === 'r' || p.t === 'q')) return true;
        break;
      }
      rr += dr; cc += dc;
    }
  }
  // bishop / queen rays
  const diag = [[1,1],[1,-1],[-1,1],[-1,-1]];
  for (const [dr, dc] of diag) {
    let rr = r + dr, cc = c + dc;
    while (inside(rr, cc)) {
      const p = board[rr][cc];
      if (p) {
        if (p.c === by && (p.t === 'b' || p.t === 'q')) return true;
        break;
      }
      rr += dr; cc += dc;
    }
  }
  return false;
}

function isInCheck(state, color) {
  const k = findKing(state.board, color);
  if (!k) return false;
  return isAttacked(state.board, k[0], k[1], otherColor(color));
}

function generatePseudoMoves(state, color) {
  const b = state.board;
  const moves = [];
  const enemy = otherColor(color);
  const push = (fr, fc, tr, tc, extra = {}) => {
    const piece = b[fr][fc];
    const target = b[tr][tc];
    const m = Object.assign({
      fr, fc, tr, tc,
      t: piece.t,
      color,
      capture: target || null,
      ep: false,
      castle: null,
      promo: null
    }, extra);
    moves.push(m);
  };

  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c];
    if (!p || p.c !== color) continue;

    if (p.t === 'p') {
      const dir = color === 'w' ? -1 : 1;
      const startRow = color === 'w' ? 6 : 1;
      const promoRow = color === 'w' ? 0 : 7;
      const r1 = r + dir;
      if (inside(r1, c) && !b[r1][c]) {
        if (r1 === promoRow) {
          for (const promo of ['q', 'r', 'b', 'n']) push(r, c, r1, c, { promo });
        } else {
          push(r, c, r1, c);
          const r2 = r + dir * 2;
          if (r === startRow && inside(r2, c) && !b[r2][c]) push(r, c, r2, c);
        }
      }
      for (const dc of [-1, 1]) {
        const tc = c + dc;
        if (!inside(r1, tc)) continue;
        const target = b[r1][tc];
        if (target && target.c === enemy) {
          if (r1 === promoRow) {
            for (const promo of ['q', 'r', 'b', 'n']) push(r, c, r1, tc, { promo });
          } else {
            push(r, c, r1, tc, { capture: target });
          }
        } else if (!target && state.ep && state.ep.r === r1 && state.ep.c === tc) {
          const capPawn = b[r][tc];
          if (capPawn && capPawn.c === enemy && capPawn.t === 'p') {
            push(r, c, r1, tc, { ep: true, capture: capPawn });
          }
        }
      }
    } else if (p.t === 'n') {
      const offs = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
      for (const [dr, dc] of offs) {
        const rr = r + dr, cc = c + dc;
        if (!inside(rr, cc)) continue;
        const target = b[rr][cc];
        if (!target || target.c === enemy) push(r, c, rr, cc);
      }
    } else if (p.t === 'b' || p.t === 'r' || p.t === 'q') {
      const dirs = [];
      if (p.t === 'b' || p.t === 'q') dirs.push([1,1],[1,-1],[-1,1],[-1,-1]);
      if (p.t === 'r' || p.t === 'q') dirs.push([1,0],[-1,0],[0,1],[0,-1]);
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (inside(rr, cc)) {
          const target = b[rr][cc];
          if (!target) push(r, c, rr, cc);
          else {
            if (target.c === enemy) push(r, c, rr, cc);
            break;
          }
          rr += dr; cc += dc;
        }
      }
    } else if (p.t === 'k') {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr, cc = c + dc;
        if (!inside(rr, cc)) continue;
        const target = b[rr][cc];
        if (!target || target.c === enemy) push(r, c, rr, cc);
      }
      // castling
      const homeRow = color === 'w' ? 7 : 0;
      if (r === homeRow && c === 4 && !isAttacked(b, r, c, enemy)) {
        const rights = state.castling;
        const kSide = color === 'w' ? rights.wK : rights.bK;
        const qSide = color === 'w' ? rights.wQ : rights.bQ;
        if (kSide && !b[homeRow][5] && !b[homeRow][6] &&
            b[homeRow][7] && b[homeRow][7].t === 'r' && b[homeRow][7].c === color &&
            !isAttacked(b, homeRow, 5, enemy) && !isAttacked(b, homeRow, 6, enemy)) {
          push(r, c, homeRow, 6, { castle: 'K' });
        }
        if (qSide && !b[homeRow][1] && !b[homeRow][2] && !b[homeRow][3] &&
            b[homeRow][0] && b[homeRow][0].t === 'r' && b[homeRow][0].c === color &&
            !isAttacked(b, homeRow, 3, enemy) && !isAttacked(b, homeRow, 2, enemy)) {
          push(r, c, homeRow, 2, { castle: 'Q' });
        }
      }
    }
  }
  return moves;
}

function applyMove(state, m) {
  const b = state.board;
  const undo = {
    turn: state.turn,
    castling: Object.assign({}, state.castling),
    ep: state.ep ? { r: state.ep.r, c: state.ep.c } : null,
    halfmove: state.halfmove,
    fullmove: state.fullmove,
    moved: b[m.fr][m.fc],
    captured: null,
    capturedSq: null
  };

  let captured = b[m.tr][m.tc];
  if (captured) {
    undo.captured = captured;
    undo.capturedSq = [m.tr, m.tc];
  }
  if (m.ep) {
    const capR = m.fr, capC = m.tc;
    const capPawn = b[capR][capC];
    if (capPawn) {
      undo.captured = capPawn;
      undo.capturedSq = [capR, capC];
      b[capR][capC] = null;
    }
    m.capture = capPawn || m.capture;
  }

  b[m.tr][m.tc] = m.promo ? { t: m.promo, c: m.color } : b[m.fr][m.fc];
  b[m.fr][m.fc] = null;

  if (m.castle) {
    const row = m.color === 'w' ? 7 : 0;
    if (m.castle === 'K') {
      b[row][5] = b[row][7];
      b[row][7] = null;
    } else {
      b[row][3] = b[row][0];
      b[row][0] = null;
    }
  }

  // castling rights
  if (m.t === 'k') {
    if (m.color === 'w') { state.castling.wK = false; state.castling.wQ = false; }
    else { state.castling.bK = false; state.castling.bQ = false; }
  }
  const revoke = (r, c) => {
    if (r === 7 && c === 0) state.castling.wQ = false;
    if (r === 7 && c === 7) state.castling.wK = false;
    if (r === 0 && c === 0) state.castling.bQ = false;
    if (r === 0 && c === 7) state.castling.bK = false;
  };
  revoke(m.fr, m.fc);
  revoke(m.tr, m.tc);

  state.ep = null;
  if (m.t === 'p' && Math.abs(m.tr - m.fr) === 2) {
    state.ep = { r: (m.fr + m.tr) / 2, c: m.tc };
  }
  state.halfmove = (m.t === 'p' || undo.captured) ? 0 : state.halfmove + 1;
  if (m.color === 'b') state.fullmove++;
  state.turn = otherColor(m.color);
  return undo;
}

function undoMove(state, m, undo) {
  const b = state.board;
  b[m.tr][m.tc] = null;
  if (undo.captured) {
    b[undo.capturedSq[0]][undo.capturedSq[1]] = undo.captured;
  }
  b[m.fr][m.fc] = undo.moved;
  if (m.castle) {
    const row = m.color === 'w' ? 7 : 0;
    if (m.castle === 'K') { b[row][7] = b[row][5]; b[row][5] = null; }
    else { b[row][0] = b[row][3]; b[row][3] = null; }
  }
  state.turn = undo.turn;
  state.castling = undo.castling;
  state.ep = undo.ep;
  state.halfmove = undo.halfmove;
  state.fullmove = undo.fullmove;
}

function legalMoves(state, color = state.turn) {
  const out = [];
  const enemy = otherColor(color);
  for (const m of generatePseudoMoves(state, color)) {
    const undo = applyMove(state, m);
    const k = findKing(state.board, color);
    const illegal = !k || isAttacked(state.board, k[0], k[1], enemy);
    undoMove(state, m, undo);
    if (!illegal) out.push(m);
  }
  return out;
}

function insufficientMaterial(board) {
  const pieces = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = board[r][c];
    if (p && p.t !== 'k') pieces.push(p);
  }
  if (pieces.length === 0) return true;
  if (pieces.length === 1 && (pieces[0].t === 'b' || pieces[0].t === 'n')) return true;
  if (pieces.length === 2 && pieces.every(p => p.t === 'b') &&
      pieces[0].c !== pieces[1].c) {
    // K+B vs K+B — treat as dead enough for this board's draw bookkeeping.
    return true;
  }
  return false;
}

function evaluate(state) {
  // Positive = good for White, in centipawns.
  let score = 0;
  let nonKing = 0;
  const b = state.board;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c];
    if (!p) continue;
    if (p.t !== 'k') nonKing++;
  }
  const endgame = nonKing <= 6;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c];
    if (!p) continue;
    const sign = p.c === 'w' ? 1 : -1;
    let val = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 }[p.t];
    const centerDist = Math.abs(r - 3.5) + Math.abs(c - 3.5);
    const centerBonus = Math.max(0, 6 - centerDist);
    if (p.t === 'p') {
      const adv = p.c === 'w' ? (6 - r) : (r - 1);
      val += adv * 11;
      if (c === 3 || c === 4) val += 7;
      else if (c === 2 || c === 5) val += 3;
    } else if (p.t === 'n') {
      val += centerBonus * 9;
    } else if (p.t === 'b') {
      val += centerBonus * 5;
    } else if (p.t === 'r') {
      val += (p.c === 'w' ? (6 - r) : (r - 1)) * 2;
      if (c === 0 || c === 7) val += 6;
    } else if (p.t === 'q') {
      val += centerBonus * 2;
    } else if (p.t === 'k') {
      if (endgame) {
        val += centerBonus * 10;
      } else {
        const home = p.c === 'w' ? 7 : 0;
        if (r === home) val += 22;
        val -= centerBonus * 2;
      }
    }
    score += sign * val;
  }
  return score;
}

function moveOrderScore(m) {
  let s = 0;
  if (m.capture) s += 1000 + (m.t ? PIECE_VAL[m.t] * 10 : 0) - (PIECE_VAL[m.capture.t] || 0);
  if (m.promo) s += 800 + (PIECE_VAL[m.promo] || 0) * 20;
  if (m.castle) s += 60;
  return s;
}

function negamax(state, depth, alpha, beta, color, deadline) {
  if (Date.now() > deadline) {
    const ev = evaluate(state);
    return (color === 'w' ? ev : -ev);
  }
  if (depth <= 0) {
    const ev = evaluate(state);
    return (color === 'w' ? ev : -ev);
  }
  const moves = legalMoves(state, color);
  if (!moves.length) {
    if (isInCheck(state, color)) return -MATE_SCORE - depth;
    return 0;
  }
  moves.sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
  let best = -Infinity;
  for (const m of moves) {
    const undo = applyMove(state, m);
    const sc = -negamax(state, depth - 1, -beta, -alpha, otherColor(color), deadline);
    undoMove(state, m, undo);
    if (sc > best) best = sc;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function pickCpuMove(state, elo, thinkingTimeMs = 0) {
  const cpuColor = state.turn;
  const moves = legalMoves(state, cpuColor);
  if (!moves.length) return null;

  const cfg = {
    400: { depth: 1, noise: 240, blunder: 0.3 },
    800: { depth: 1, noise: 115, blunder: 0.12 },
    1200: { depth: 2, noise: 55, blunder: 0.05 },
    1600: { depth: 2, noise: 18, blunder: 0 },
    2000: { depth: 3, noise: 4, blunder: 0 }
  }[elo] || { depth: 1, noise: 100, blunder: 0.1 };

  if (cfg.blunder && Math.random() < cfg.blunder) {
    // Human-ish slip: prefer a capture sometimes, otherwise any legal move.
    const caps = moves.filter(m => m.capture);
    const pool = caps.length && Math.random() < 0.6 ? caps : moves;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  moves.sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
  const deadline = Date.now() + 1200 + thinkingTimeMs;
  let bestMove = moves[0];
  let bestScore = -Infinity;
  const rootMoves = moves.slice();

  for (const m of rootMoves) {
    const undo = applyMove(state, m);
    const sc = -negamax(state, cfg.depth - 1, -Infinity, Infinity, otherColor(cpuColor), deadline);
    undoMove(state, m, undo);
    const noisy = sc + (cfg.noise ? (Math.random() - 0.5) * cfg.noise : 0);
    if (noisy > bestScore) {
      bestScore = noisy;
      bestMove = m;
    }
    if (Date.now() > deadline && rootMoves.length > 1) {
      // Time is up; keep best found so far.
      break;
    }
  }
  return bestMove;
}

/* ────────────────────────────────────────────────────────────────
   6. Board rendering — 2D, 2.5D and 3D canvas views, 5 icon sets
   ──────────────────────────────────────────────────────────────── */
const boardCanvas = $('#board2d');
const bctx = boardCanvas ? boardCanvas.getContext('2d') : null;
let boardLayout = null;
const neoCache = new Map();

const ui = {
  state: newChessState(),
  selected: null,
  legal: [],
  allLegal: [],
  lastMove: null,
  orientation: 'w',
  iconSet: 'classic',
  view: '2d',
  elo: 400,
  hints: true,
  thinking: false,
  gameId: 0,
  outcome: null,
  hasMoved: false,
  history: [],
  capturedByWhite: [], // pieces captured by White (Black pieces)
  capturedByBlack: [], // pieces captured by Black (White pieces)
  scores: { w: 0, b: 0 },
  cursor: null,
  hover: null,
  promoPending: null,
  promoReturnFocus: null
};

function readBoardColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  return {
    sqL: g('--sq-l', '#e5e5e5'),
    sqD: g('--sq-d', '#292929'),
    ink: g('--ink', '#0a0a0a'),
    panel: g('--panel', '#efefef'),
    panel2: g('--panel-2', '#dedede'),
    muted: g('--muted', '#4b4b4b')
  };
}

function computeLayout(w, h, view, orientation) {
  const L = { w, h, view, orientation };
  if (view === '2d') {
    const outer = Math.max(8, Math.min(w, h) * 0.022);
    const gutter = Math.max(17, w * 0.034);
    const size = Math.max(120, Math.min(w - (outer + gutter) * 2, h - (outer + gutter) * 2));
    L.type = '2d';
    L.size = size;
    L.sq = size / 8;
    L.gutter = gutter;
    L.bx = (w - size) / 2;
    L.by = (h - size) / 2;
  } else {
    const is3d = view === '3d';
    L.type = 'proj';
    L.cx = w / 2;
    L.topY = h * (is3d ? 0.225 : 0.195);
    L.bottomY = h * 0.955;
    L.topW = w * (is3d ? 0.62 : 0.695);
    L.bottomW = w * (is3d ? 0.90 : 0.925);
  }
  L.project = (u, v) => {
    const width = L.topW + (L.bottomW - L.topW) * v;
    return [L.cx + (u - 0.5) * width, L.topY + (L.bottomY - L.topY) * v];
  };
  L.oriented = (r, c) => {
    return orientation === 'w' ? [r, c] : [7 - r, 7 - c];
  };
  L.quad = (r, c) => {
    const [or, oc] = L.oriented(r, c);
    const u0 = oc / 8, u1 = (oc + 1) / 8;
    const v0 = or / 8, v1 = (or + 1) / 8;
    if (L.type === '2d') {
      const x0 = L.bx + u0 * L.size;
      const x1 = L.bx + u1 * L.size;
      const y0 = L.by + v0 * L.size;
      const y1 = L.by + v1 * L.size;
      return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    }
    return [L.project(u0, v0), L.project(u1, v0), L.project(u1, v1), L.project(u0, v1)];
  };
  L.center = (r, c) => {
    const q = L.quad(r, c);
    return [
      (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4,
      (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4
    ];
  };
  L.cellWidthAt = (r, c) => {
    if (L.type === '2d') return L.sq;
    const [or] = L.oriented(r, c);
    const v = (or + 0.5) / 8;
    const width = L.topW + (L.bottomW - L.topW) * v;
    return width / 8;
  };
  return L;
}

function quadPath(ctx, q) {
  ctx.beginPath();
  ctx.moveTo(q[0][0], q[0][1]);
  ctx.lineTo(q[1][0], q[1][1]);
  ctx.lineTo(q[2][0], q[2][1]);
  ctx.lineTo(q[3][0], q[3][1]);
  ctx.closePath();
}

function shrinkQuad(q, factor) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
  const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  return q.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor]);
}

function pointInQuad(px, py, q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    if (Math.abs(cross) < 0.0001) continue;
    const s = cross > 0 ? 1 : -1;
    if (!sign) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function isDarkSquare(r, c) { return (r + c) % 2 === 1; }

function getNeoPiece(piece) {
  const key = piece.c + piece.t;
  if (neoCache.has(key)) return neoCache.get(key);
  const size = 40;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  const solid = piece.c === 'w' ? '#f4f4f4' : '#0e0e0e';
  const outline = piece.c === 'w' ? '#0a0a0a' : '#f4f4f4';
  g.font = '700 34px "DejaVu Sans", "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 2.4;
  g.strokeStyle = outline;
  g.strokeText(GLYPHS[piece.t], size / 2, size / 2 + 1);
  g.fillStyle = solid;
  g.fillText(GLYPHS[piece.t], size / 2, size / 2 + 1);
  neoCache.set(key, c);
  return c;
}

function drawPiece(ctx, piece, cx, cy, cellW, opts) {
  const { persp, squareDark } = opts;
  const style = ui.iconSet;
  let size = cellW * (persp ? 1.04 : 1.06);
  if (style === 'bold') size *= 1.06;
  if (style === 'line') size *= 1.01;

  const lightFill = '#f4f4f4';
  const darkFill = '#0d0d0d';
  const mainFill = piece.c === 'w' ? lightFill : darkFill;
  const contrast = piece.c === 'w' ? '#0a0a0a' : '#f4f4f4';
  const lineContrast = squareDark ? '#ededed' : '#121212';

  let lift = 0;
  if (persp) {
    const is3d = ui.view === '3d';
    lift = size * (is3d ? 0.24 : 0.12);
    const baseY = cy + size * 0.33;
    const shadowX = cx + (is3d ? size * 0.06 : size * 0.02);
    // ground shadow
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.34)';
    ctx.beginPath();
    ctx.ellipse(shadowX, baseY + cellW * 0.05, cellW * 0.33, cellW * 0.105, 0, 0, Math.PI * 2);
    ctx.fill();
    // stepped pedestal rings
    const rings = is3d ? 3 : 2;
    const ringFill = style === 'line' ? (squareDark ? '#ededed' : '#121212') : mainFill;
    const ringStroke = style === 'line' ? (squareDark ? '#ededed' : '#121212')
      : (piece.c === 'w' ? '#0a0a0a' : '#f4f4f4');
    ctx.lineWidth = Math.max(1, size * 0.032);
    for (let i = rings - 1; i >= 0; i--) {
      const ry = baseY - i * size * (is3d ? 0.062 : 0.06);
      const rw = cellW * (0.31 - i * 0.04);
      ctx.beginPath();
      ctx.ellipse(cx, ry, rw, cellW * 0.088, 0, 0, Math.PI * 2);
      if (style === 'line') {
        ctx.strokeStyle = ringStroke;
        ctx.stroke();
      } else {
        ctx.fillStyle = ringFill;
        ctx.fill();
        ctx.strokeStyle = ringStroke;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  const gx = cx;
  const gy = cy - lift + size * 0.04;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  if (style === 'neo') {
    const spr = getNeoPiece(piece);
    ctx.imageSmoothingEnabled = false;
    const drawSize = size * (persp ? 0.96 : 0.98);
    if (persp) {
      // pixel drop shadow
      ctx.globalAlpha = 0.3;
      ctx.drawImage(spr, gx - drawSize / 2 + 2, gy - drawSize / 2 + 3, drawSize, drawSize);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(spr, gx - drawSize / 2, gy - drawSize / 2, drawSize, drawSize);
    ctx.restore();
    return;
  }

  ctx.font = `${style === 'bold' ? '700' : '400'} ${size}px "DejaVu Sans", "Noto Sans Symbols 2", "Segoe UI Symbol", Georgia, serif`;
  const glyph = GLYPHS[piece.t];

  if (style === 'line') {
    ctx.lineWidth = Math.max(1.4, size * 0.032);
    ctx.strokeStyle = lineContrast;
    ctx.strokeText(glyph, gx, gy);
  } else if (style === 'solid') {
    ctx.lineWidth = Math.max(1, size * 0.024);
    ctx.strokeStyle = contrast;
    ctx.fillStyle = mainFill;
    ctx.strokeText(glyph, gx, gy);
    ctx.fillText(glyph, gx, gy);
  } else if (style === 'bold') {
    ctx.lineWidth = Math.max(2, size * 0.045);
    ctx.strokeStyle = contrast;
    ctx.fillStyle = mainFill;
    ctx.strokeText(glyph, gx, gy);
    ctx.fillText(glyph, gx, gy);
  } else {
    // classic
    ctx.lineWidth = Math.max(1.2, size * 0.03);
    ctx.strokeStyle = contrast;
    ctx.fillStyle = mainFill;
    ctx.strokeText(glyph, gx, gy);
    ctx.fillText(glyph, gx, gy);
  }
  ctx.restore();
}

function drawBoard() {
  if (!bctx || !boardCanvas) return;
  const rect = boardCanvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  const w = rect.width, h = rect.height;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (boardCanvas.width !== bw || boardCanvas.height !== bh) {
    boardCanvas.width = bw;
    boardCanvas.height = bh;
  }
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  bctx.clearRect(0, 0, w, h);

  const col = readBoardColors();
  const L = computeLayout(w, h, ui.view, ui.orientation);
  boardLayout = L;
  const persp = L.type === 'proj';

  // frame / base
  if (!persp) {
    const pad = L.gutter;
    bctx.fillStyle = '#0b0b0b';
    bctx.fillRect(L.bx - pad, L.by - pad, L.size + pad * 2, L.size + pad * 2);
  } else {
    const is3d = ui.view === '3d';
    const bl = L.project(0, 1), br = L.project(1, 1);
    const drop = h * (is3d ? 0.058 : 0.032);
    // drop shadow on panel
    bctx.fillStyle = 'rgba(0,0,0,.28)';
    bctx.beginPath();
    bctx.moveTo(bl[0] - 8, bl[1] + drop + 12);
    bctx.lineTo(br[0] + 8, br[1] + drop + 12);
    bctx.lineTo(br[0] + 8, br[1]);
    bctx.lineTo(bl[0] - 8, bl[1]);
    bctx.closePath();
    bctx.fill();

    // outer frame polygon
    const outer = (() => {
      const outTopW = L.topW + 26, outBotW = L.bottomW + 26;
      const outTopY = L.topY - 8, outBotY = L.bottomY + 3;
      return [
        [L.cx - outTopW / 2, outTopY],
        [L.cx + outTopW / 2, outTopY],
        [L.cx + outBotW / 2, outBotY],
        [L.cx - outBotW / 2, outBotY]
      ];
    })();
    bctx.fillStyle = '#0b0b0b';
    quadPath(bctx, outer);
    bctx.fill();

    // front skirt
    const grad = bctx.createLinearGradient(0, bl[1], 0, bl[1] + drop);
    grad.addColorStop(0, '#1e1e1e');
    grad.addColorStop(1, '#080808');
    bctx.fillStyle = grad;
    bctx.beginPath();
    bctx.moveTo(bl[0] - 13, bl[1] + 3);
    bctx.lineTo(br[0] + 13, br[1] + 3);
    bctx.lineTo(br[0] + 13, br[1] + 3 + drop);
    bctx.lineTo(bl[0] - 13, bl[1] + 3 + drop);
    bctx.closePath();
    bctx.fill();
    // side faces
    bctx.fillStyle = '#151515';
    const tl = L.project(0, 0), tr = L.project(1, 0);
    bctx.beginPath();
    bctx.moveTo(tl[0] - 13, tl[1] - 8);
    bctx.lineTo(bl[0] - 13, bl[1] + 3);
    bctx.lineTo(bl[0] - 13, bl[1] + 3 + drop);
    bctx.lineTo(tl[0] - 13, tl[1] - 8 + drop * 0.45);
    bctx.closePath();
    bctx.fill();
    bctx.beginPath();
    bctx.moveTo(tr[0] + 13, tr[1] - 8);
    bctx.lineTo(br[0] + 13, br[1] + 3);
    bctx.lineTo(br[0] + 13, br[1] + 3 + drop);
    bctx.lineTo(tr[0] + 13, tr[1] - 8 + drop * 0.45);
    bctx.closePath();
    bctx.fill();
  }

  // squares
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const q = L.quad(r, c);
    quadPath(bctx, q);
    bctx.fillStyle = isDarkSquare(r, c) ? col.sqD : col.sqL;
    bctx.fill();
  }

  // last move + selected highlights
  const drawOverlay = (r, c, lightAlpha, darkAlpha) => {
    const q = L.quad(r, c);
    quadPath(bctx, q);
    bctx.fillStyle = isDarkSquare(r, c)
      ? `rgba(255,255,255,${darkAlpha})`
      : `rgba(10,10,10,${lightAlpha})`;
    bctx.fill();
  };
  if (ui.lastMove) {
    drawOverlay(ui.lastMove.fr, ui.lastMove.fc, .11, .18);
    drawOverlay(ui.lastMove.tr, ui.lastMove.tc, .11, .18);
  }
  if (ui.hover && !ui.thinking && ui.state.turn === 'w') {
    const sameSel = ui.selected && ui.selected.r === ui.hover.r && ui.selected.c === ui.hover.c;
    if (!sameSel) {
      const q = L.quad(ui.hover.r, ui.hover.c);
      quadPath(bctx, q);
      bctx.fillStyle = isDarkSquare(ui.hover.r, ui.hover.c)
        ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.18)';
      bctx.fill();
    }
  }
  if (ui.selected) {
    const q = L.quad(ui.selected.r, ui.selected.c);
    const inset = shrinkQuad(q, 0.9);
    quadPath(bctx, inset);
    bctx.lineWidth = Math.max(2.5, L.cellWidthAt(ui.selected.r, ui.selected.c) * 0.065);
    bctx.strokeStyle = isDarkSquare(ui.selected.r, ui.selected.c) ? '#f2f2f2' : '#0a0a0a';
    bctx.stroke();
  }
  // check indicator
  const colorInCheck = (ui.outcome && ui.outcome.over)
    ? (ui.outcome.type === 'checkmate' && ui.outcome.winner ? otherColor(ui.outcome.winner) : null)
    : ui.state.turn;
  {
    if (colorInCheck && isInCheck(ui.state, colorInCheck)) {
      const k = findKing(ui.state.board, colorInCheck);
      if (k) {
        const q = L.quad(k[0], k[1]);
        const inset = shrinkQuad(q, 0.86);
        quadPath(bctx, inset);
        bctx.lineWidth = Math.max(2, L.cellWidthAt(k[0], k[1]) * 0.05);
        bctx.setLineDash([5, 4]);
        bctx.strokeStyle = isDarkSquare(k[0], k[1]) ? '#f2f2f2' : '#0a0a0a';
        bctx.stroke();
        bctx.setLineDash([]);
      }
    }
  }

  // coordinates — parked in the dark frame gutter so pieces stay clean
  bctx.save();
  bctx.textAlign = 'center';
  bctx.textBaseline = 'middle';
  if (!persp) {
    const fs = clamp(L.sq * 0.2, 8, 11);
    bctx.font = `${fs}px "Silkscreen", "DejaVu Sans", monospace`;
    bctx.fillStyle = 'rgba(238,238,238,.86)';
    for (let or = 0; or < 8; or++) {
      const r = ui.orientation === 'w' ? or : 7 - or;
      const y = L.by + (or + 0.5) * L.sq;
      bctx.fillText(String(8 - r), L.bx - L.gutter * 0.5, y);
    }
    for (let oc = 0; oc < 8; oc++) {
      const c = ui.orientation === 'w' ? oc : 7 - oc;
      const x = L.bx + (oc + 0.5) * L.sq;
      bctx.fillText(FILES[c], x, L.by + L.size + L.gutter * 0.52);
    }
  } else {
    const is3d = ui.view === '3d';
    const drop = h * (is3d ? 0.058 : 0.032);
    const fs = clamp(h * 0.02, 8, 11);
    bctx.font = `${fs}px "Silkscreen", "DejaVu Sans", monospace`;
    bctx.fillStyle = 'rgba(238,238,238,.88)';
    for (let or = 0; or < 8; or++) {
      const r = ui.orientation === 'w' ? or : 7 - or;
      const p = L.project(0, (or + 0.5) / 8);
      bctx.fillText(String(8 - r), p[0] - 15, p[1]);
    }
    for (let oc = 0; oc < 8; oc++) {
      const c = ui.orientation === 'w' ? oc : 7 - oc;
      const p = L.project((oc + 0.5) / 8, 1);
      const y = clamp(p[1] + 4 + drop * 0.45, 8, h - 5);
      bctx.fillText(FILES[c], p[0], y);
    }
  }
  bctx.restore();

  // pieces — back to front
  for (let or = 0; or < 8; or++) {
    for (let oc = 0; oc < 8; oc++) {
      const r = ui.orientation === 'w' ? or : 7 - or;
      const c = ui.orientation === 'w' ? oc : 7 - oc;
      const piece = ui.state.board[r][c];
      if (!piece) continue;
      const [cx, cy] = L.center(r, c);
      drawPiece(bctx, piece, cx, cy, L.cellWidthAt(r, c), {
        persp,
        squareDark: isDarkSquare(r, c)
      });
    }
  }

  // legal move hints
  if (ui.hints && ui.selected && ui.legal.length) {
    for (const m of ui.legal) {
      const [cx, cy] = L.center(m.tr, m.tc);
      const cell = L.cellWidthAt(m.tr, m.tc);
      const dark = isDarkSquare(m.tr, m.tc);
      const markColor = dark ? '#f4f4f4' : '#0a0a0a';
      const isCapture = !!m.capture || m.ep;
      bctx.save();
      bctx.strokeStyle = markColor;
      bctx.fillStyle = markColor;
      if (isCapture) {
        const rx = cell * (persp ? 0.34 : 0.30);
        const ry = persp ? cell * 0.25 : rx;
        bctx.lineWidth = Math.max(1.8, cell * 0.04);
        bctx.setLineDash([Math.max(3, cell * 0.09), Math.max(2, cell * 0.06)]);
        bctx.beginPath();
        bctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        bctx.stroke();
      } else {
        const rad = cell * (persp ? 0.105 : 0.12);
        bctx.beginPath();
        if (persp) bctx.ellipse(cx, cy, rad, rad * 0.72, 0, 0, Math.PI * 2);
        else bctx.arc(cx, cy, rad, 0, Math.PI * 2);
        bctx.fill();
      }
      bctx.restore();
    }
  }

  // keyboard cursor
  if (ui.cursor && document.activeElement === boardCanvas) {
    const q = shrinkQuad(L.quad(ui.cursor.r, ui.cursor.c), 0.82);
    quadPath(bctx, q);
    bctx.save();
    bctx.setLineDash([4, 3]);
    bctx.lineWidth = 1.6;
    bctx.strokeStyle = isDarkSquare(ui.cursor.r, ui.cursor.c) ? '#f2f2f2' : '#0a0a0a';
    bctx.stroke();
    bctx.restore();
  }
}

let resizeRaf = 0;
function redrawBoard() {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(drawBoard);
}

/* ────────────────────────────────────────────────────────────────
   7. Game UI state + interaction
   ──────────────────────────────────────────────────────────────── */
function updateScoreboard() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
  set('score-w', ui.scores.w);
  set('score-b', ui.scores.b);

  const tdot = $('#tdot');
  const tlabel = $('#tlabel');
  const status = $('#game-status');
  const turnline = $('#turnline');
  const st = ui.state;
  const inCheck = !ui.outcome || !ui.outcome.over ? isInCheck(st, st.turn) : false;

  if (status) {
    const over = !!(ui.outcome && ui.outcome.over);
    status.classList.toggle('over', over);
    status.classList.toggle('check', !over && inCheck);
  }
  if (boardCanvas) boardCanvas.style.cursor = ui.thinking ? 'progress' : 'pointer';

  if (ui.outcome && ui.outcome.over) {
    if (tdot) tdot.classList.remove('thinking');
    if (tlabel) tlabel.textContent = 'Game over';
    if (turnline) turnline.textContent = 'GAME OVER';
    if (status) {
      if (ui.outcome.type === 'checkmate') {
        status.textContent = ui.outcome.winner === 'w' ? 'Checkmate — you win' : 'Checkmate — CPU wins';
      } else if (ui.outcome.type === 'stalemate') {
        status.textContent = 'Stalemate — draw';
      } else {
        status.textContent = 'Draw';
      }
    }
    return;
  }

  if (ui.thinking) {
    if (tdot) tdot.classList.add('thinking');
    if (tlabel) tlabel.textContent = 'CPU thinking…';
    if (turnline) turnline.textContent = 'BLACK TO MOVE';
    if (status) status.textContent = inCheck ? 'Check! CPU is thinking…' : 'CPU is thinking…';
    return;
  }

  if (tdot) tdot.classList.remove('thinking');
  if (tlabel) tlabel.textContent = st.turn === 'w' ? 'Your turn' : 'CPU thinking…';
  if (turnline) turnline.textContent = st.turn === 'w' ? 'WHITE TO MOVE' : 'BLACK TO MOVE';
  if (status) {
    if (st.turn === 'w') {
      if (inCheck) status.textContent = 'Check! Your move';
      else status.textContent = ui.hasMoved ? 'Your move' : 'Your move — pick a white piece';
    } else {
      status.textContent = inCheck ? 'Check! CPU is thinking…' : 'CPU is thinking…';
    }
  }
}

function renderMoveList() {
  const box = $('#move-list');
  if (!box) return;
  if (!ui.history.length) {
    box.innerHTML = '<p class="empty">No moves yet.</p>';
    return;
  }
  box.innerHTML = '';
  ui.history.forEach((row, i) => {
    const div = document.createElement('div');
    div.className = 'mrow';
    const num = document.createElement('span');
    num.className = 'mnum';
    num.textContent = (i + 1) + '.';
    const w = document.createElement('span');
    w.className = 'mv';
    w.textContent = row.white || '';
    const b = document.createElement('span');
    b.className = 'mv';
    b.textContent = row.black || '';
    div.append(num, w, b);
    box.appendChild(div);
  });
  box.scrollTop = box.scrollHeight;
}

function renderCaptured() {
  const render = (elId, list) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('span');
      empty.className = 'caps-empty';
      empty.textContent = '—';
      el.appendChild(empty);
      return;
    }
    for (const p of list) {
      const span = document.createElement('span');
      span.textContent = GLYPHS[p.t];
      span.setAttribute('aria-label', (p.c === 'w' ? 'White ' : 'Black ') + PIECE_NAME[p.t].toLowerCase());
      el.appendChild(span);
    }
  };
  render('cap-w', ui.capturedByWhite);
  render('cap-b', ui.capturedByBlack);
}

function pushToast(text) {
  const box = $('#capture-toasts');
  if (!box) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = text;
  box.appendChild(toast);
  setTimeout(() => toast.remove(), 1750);
}

function refreshAll() {
  updateScoreboard();
  renderMoveList();
  renderCaptured();
  redrawBoard();
}

function outcomeFor(state) {
  const moves = legalMoves(state, state.turn);
  const inCheck = isInCheck(state, state.turn);
  if (!moves.length) {
    if (inCheck) {
      return { over: true, type: 'checkmate', winner: otherColor(state.turn), inCheck, moves };
    }
    return { over: true, type: 'stalemate', winner: null, inCheck, moves };
  }
  if (state.halfmove >= 100 || insufficientMaterial(state.board)) {
    return { over: true, type: 'draw', winner: null, inCheck, moves };
  }
  return { over: false, type: 'ongoing', winner: null, inCheck, moves };
}

function uciFor(m) {
  return squareName(m.fr, m.fc) + squareName(m.tr, m.tc) + (m.promo || '');
}

function playMove(m) {
  const color = m.color;
  const captured = m.capture || null;
  const uci = uciFor(m);

  applyMove(ui.state, m);

  if (captured) {
    if (color === 'w') {
      ui.capturedByWhite.push({ t: captured.t, c: captured.c });
      ui.scores.w += PIECE_VAL[captured.t] || 0;
      pushToast('CAPTURED · BLACK ' + PIECE_NAME[captured.t]);
    } else {
      ui.capturedByBlack.push({ t: captured.t, c: captured.c });
      ui.scores.b += PIECE_VAL[captured.t] || 0;
      pushToast('CAPTURED · WHITE ' + PIECE_NAME[captured.t]);
    }
  }

  if (color === 'w') {
    ui.history.push({ white: uci, black: '' });
  } else if (ui.history.length) {
    ui.history[ui.history.length - 1].black = uci;
  } else {
    ui.history.push({ white: '', black: uci });
  }

  ui.lastMove = { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc };
  ui.selected = null;
  ui.legal = [];
  ui.hasMoved = true;
  ui.outcome = outcomeFor(ui.state);
  ui.allLegal = ui.outcome.moves;

  if (ui.outcome.over) {
    ui.thinking = false;
    refreshAll();
    return;
  }

  if (ui.state.turn === 'b') {
    ui.thinking = true;
    refreshAll();
    scheduleCpu();
  } else {
    ui.thinking = false;
    refreshAll();
  }
}

function scheduleCpu() {
  const token = ui.gameId;
  const elo = ui.elo;
  window.setTimeout(() => {
    if (token !== ui.gameId || !ui.thinking || ui.state.turn !== 'b') return;
    let move = null;
    try {
      move = pickCpuMove(ui.state, elo);
    } catch (err) {
      console.error('CPU move failed', err);
    }
    if (token !== ui.gameId) return;
    if (!move) {
      ui.thinking = false;
      ui.outcome = outcomeFor(ui.state);
      refreshAll();
      return;
    }
    ui.thinking = false;
    playMove(move);
  }, 320);
}

function selectSquare(r, c) {
  const piece = ui.state.board[r][c];
  if (!piece || piece.c !== 'w') {
    ui.selected = null;
    ui.legal = [];
    redrawBoard();
    return;
  }
  ui.selected = { r, c };
  ui.legal = ui.allLegal.filter(m => m.fr === r && m.fc === c);
  redrawBoard();
}

function openPromotion(choices) {
  ui.promoPending = choices;
  const modal = $('#promo-modal');
  if (!modal) return;
  ui.promoReturnFocus = document.activeElement;
  modal.hidden = false;
  const first = modal.querySelector('.promo-btn');
  if (first) first.focus();
}

function closePromotion(restoreFocus = true) {
  ui.promoPending = null;
  const modal = $('#promo-modal');
  if (modal) modal.hidden = true;
  if (restoreFocus) {
    const target = ui.promoReturnFocus && document.contains(ui.promoReturnFocus)
      ? ui.promoReturnFocus : boardCanvas;
    if (target && target.focus) target.focus();
  }
}

function handleSquare(r, c) {
  if (!r && r !== 0) return;
  if (ui.outcome && ui.outcome.over) return;
  if (ui.thinking || ui.state.turn !== 'w' || ui.promoPending) return;
  const piece = ui.state.board[r][c];

  if (ui.selected) {
    const choices = ui.legal.filter(m => m.tr === r && m.tc === c);
    if (choices.length) {
      if (choices.length > 1 && choices[0].promo) {
        openPromotion(choices);
        return;
      }
      playMove(choices[0]);
      return;
    }
  }

  if (piece && piece.c === 'w') {
    if (ui.selected && ui.selected.r === r && ui.selected.c === c) {
      ui.selected = null;
      ui.legal = [];
      redrawBoard();
    } else {
      selectSquare(r, c);
    }
    return;
  }

  if (ui.selected) {
    // clicked an empty / enemy square that isn't a legal target: drop selection
    ui.selected = null;
    ui.legal = [];
    redrawBoard();
  }
}

function locateSquare(clientX, clientY) {
  const rect = boardCanvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
  const L = boardLayout || computeLayout(rect.width, rect.height, ui.view, ui.orientation);
  if (L.type === '2d') {
    const oc = Math.floor((x - L.bx) / L.sq);
    const or = Math.floor((y - L.by) / L.sq);
    if (oc < 0 || oc > 7 || or < 0 || or > 7) return null;
    return L.orientation === 'w' ? { r: or, c: oc } : { r: 7 - or, c: 7 - oc };
  }
  for (let or = 0; or < 8; or++) for (let oc = 0; oc < 8; oc++) {
    const r = L.orientation === 'w' ? or : 7 - or;
    const c = L.orientation === 'w' ? oc : 7 - oc;
    if (pointInQuad(x, y, L.quad(r, c))) return { r, c };
  }
  return null;
}

function onBoardPointerDown(e) {
  if (!boardCanvas) return;
  e.preventDefault();
  const sq = locateSquare(e.clientX, e.clientY);
  if (!sq) return;
  ui.cursor = sq;
  handleSquare(sq.r, sq.c);
}

function onBoardKeyDown(e) {
  if (e.key === 'Escape') {
    ui.selected = null;
    ui.legal = [];
    redrawBoard();
    return;
  }
  if (e.key === 'f' || e.key === 'F') {
    toggleFlip();
    return;
  }
  const dirs = {
    ArrowUp: [-1, 0], ArrowDown: [1, 0],
    ArrowLeft: [0, -1], ArrowRight: [0, 1]
  };
  if (dirs[e.key]) {
    e.preventDefault();
    if (!ui.cursor) ui.cursor = { r: ui.orientation === 'w' ? 6 : 1, c: 4 };
    else {
      const [dr, dc] = dirs[e.key];
      ui.cursor = { r: clamp(ui.cursor.r + dr, 0, 7), c: clamp(ui.cursor.c + dc, 0, 7) };
    }
    redrawBoard();
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (!ui.cursor) ui.cursor = { r: ui.orientation === 'w' ? 6 : 1, c: 4 };
    handleSquare(ui.cursor.r, ui.cursor.c);
  }
}

function loadChessPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(CHESS_PREFS_KEY) || 'null');
    if (!p || typeof p !== 'object') return;
    if (['classic', 'bold', 'line', 'solid', 'neo'].includes(p.iconSet)) ui.iconSet = p.iconSet;
    if (['2d', '25d', '3d'].includes(p.view)) ui.view = p.view;
    if ([400, 800, 1200, 1600, 2000].includes(Number(p.elo))) ui.elo = Number(p.elo);
    if (typeof p.hints === 'boolean') ui.hints = p.hints;
    if (p.orientation === 'w' || p.orientation === 'b') ui.orientation = p.orientation;
  } catch (_) {}
}

function saveChessPrefs() {
  try {
    localStorage.setItem(CHESS_PREFS_KEY, JSON.stringify({
      iconSet: ui.iconSet,
      view: ui.view,
      elo: ui.elo,
      hints: ui.hints,
      orientation: ui.orientation
    }));
  } catch (_) {}
}

function syncChessControls() {
  $$('.set-btn').forEach(b => {
    const on = b.dataset.set === ui.iconSet;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $$('.view-btn').forEach(b => {
    const on = b.dataset.view === ui.view;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $$('.ai-btn').forEach(b => {
    const on = Number(b.dataset.elo) === ui.elo;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const hintsBtn = $('#btn-hints');
  if (hintsBtn) {
    hintsBtn.classList.toggle('on', ui.hints);
    hintsBtn.setAttribute('aria-pressed', String(ui.hints));
    const label = $('#hints-text');
    if (label) label.textContent = ui.hints ? 'HINTS ON' : 'HINTS OFF';
  }
}

function toggleFlip() {
  ui.orientation = ui.orientation === 'w' ? 'b' : 'w';
  saveChessPrefs();
  redrawBoard();
}

function newGame() {
  ui.gameId++;
  ui.state = newChessState();
  ui.selected = null;
  ui.legal = [];
  ui.allLegal = legalMoves(ui.state, 'w');
  ui.lastMove = null;
  ui.thinking = false;
  ui.outcome = null;
  ui.hasMoved = false;
  ui.hover = null;
  ui.history = [];
  ui.capturedByWhite = [];
  ui.capturedByBlack = [];
  ui.scores = { w: 0, b: 0 };
  ui.cursor = ui.orientation === 'w' ? { r: 6, c: 4 } : { r: 1, c: 3 };
  closePromotion(false);
  const toasts = $('#capture-toasts');
  if (toasts) toasts.innerHTML = '';
  refreshAll();
}

function bindGameControls() {
  if (!boardCanvas) return;
  boardCanvas.addEventListener('pointerdown', onBoardPointerDown);
  boardCanvas.addEventListener('keydown', onBoardKeyDown);
  boardCanvas.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    const sq = locateSquare(e.clientX, e.clientY);
    const prev = ui.hover;
    if ((!sq && !prev) || (sq && prev && sq.r === prev.r && sq.c === prev.c)) return;
    ui.hover = sq;
    redrawBoard();
  });
  boardCanvas.addEventListener('pointerleave', () => {
    if (ui.hover) { ui.hover = null; redrawBoard(); }
  });
  boardCanvas.addEventListener('focus', () => {
    if (!ui.cursor) ui.cursor = { r: ui.orientation === 'w' ? 6 : 1, c: 4 };
    redrawBoard();
  });
  boardCanvas.addEventListener('blur', redrawBoard);

  const newBtn = $('#btn-new');
  if (newBtn) newBtn.addEventListener('click', newGame);
  const flipBtn = $('#btn-flip');
  if (flipBtn) flipBtn.addEventListener('click', toggleFlip);
  const hintsBtn = $('#btn-hints');
  if (hintsBtn) hintsBtn.addEventListener('click', () => {
    ui.hints = !ui.hints;
    syncChessControls();
    saveChessPrefs();
    redrawBoard();
  });

  $$('.set-btn').forEach(btn => btn.addEventListener('click', () => {
    ui.iconSet = btn.dataset.set || 'classic';
    syncChessControls();
    saveChessPrefs();
    redrawBoard();
  }));

  $$('.view-btn').forEach(btn => btn.addEventListener('click', () => {
    ui.view = btn.dataset.view || '2d';
    syncChessControls();
    saveChessPrefs();
    redrawBoard();
  }));

  $$('.ai-btn').forEach(btn => btn.addEventListener('click', () => {
    ui.elo = parseInt(btn.dataset.elo || '400', 10);
    syncChessControls();
    saveChessPrefs();
  }));

  // promotion modal
  const modal = $('#promo-modal');
  if (modal) {
    modal.addEventListener('click', e => {
      if (e.target === modal) closePromotion();
    });
    $$('.promo-btn', modal).forEach(btn => btn.addEventListener('click', () => {
      const choice = btn.dataset.promo;
      const pending = ui.promoPending;
      if (!pending) { closePromotion(); return; }
      const move = pending.find(m => m.promo === choice) || pending[0];
      closePromotion(false);
      playMove(move);
      boardCanvas.focus({ preventScroll: true });
    }));
    const cancel = $('#promo-cancel');
    if (cancel) cancel.addEventListener('click', () => closePromotion());
    modal.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); closePromotion(); return; }
      if (e.key === 'Tab') {
        const focusables = $$('button', modal);
        const idx = focusables.indexOf(document.activeElement);
        if (e.shiftKey && idx <= 0) { e.preventDefault(); focusables[focusables.length - 1].focus(); }
        else if (!e.shiftKey && idx === focusables.length - 1) { e.preventDefault(); focusables[0].focus(); }
      }
    });
  }

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => redrawBoard());
    ro.observe(boardCanvas);
  }
  window.addEventListener('resize', redrawBoard);
  window.addEventListener('load', redrawBoard);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => redrawBoard()).catch(() => {});
  }
}

function initGame() {
  if (!boardCanvas) return;
  loadChessPrefs();
  ui.allLegal = legalMoves(ui.state, 'w');
  ui.hasMoved = false;
  ui.cursor = ui.orientation === 'w' ? { r: 6, c: 4 } : { r: 1, c: 3 };
  bindGameControls();
  syncChessControls();
  refreshAll();
  redrawBoard();
}

/* ────────────────────────────────────────────────────────────────
   8. Boot
   ──────────────────────────────────────────────────────────────── */
function boot() {
  initTheme();
  initScrollChrome();
  initReveal();
  initLamp();
  initOrbit();
  initGame();
  initGitHub().catch(err => {
    console.error('GitHub signal failed', err);
    setArchiveNote('offline');
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
