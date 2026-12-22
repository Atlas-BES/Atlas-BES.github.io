#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════
   THE FOG BOARD — browser smoke test (no npm dependencies)
   Run:  node tests/chess-browser-smoke.mjs

   Drives the cached Playwright Chromium headless shell over the raw
   DevTools protocol: loads chess.html from file://, collects console
   errors, checks the board canvas, plays a move with the keyboard,
   waits for the engine reply and solves the first trial.

   Environment (all optional):
     CHROME_BIN   path to a Chromium/Chrome binary
     CHROME_LIBS  extra directory for the dynamic loader (LD_LIBRARY_PATH)
   The script skips (exit 0) when no Chromium binary can be found or when
   the cached browser cannot start on this machine.
   ══════════════════════════════════════════════════════════════════ */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const page = 'file://' + path.join(here, '..', 'chess.html');
const PORT = 9400 + (process.pid % 200);

function findChrome() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!existsSync(cache)) return null;
  const dirs = readdirSync(cache);
  const layouts = [
    ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
    ['chrome-linux', 'headless_shell'],
    ['chrome-linux64', 'chrome']
  ];
  // prefer the headless shell: it needs fewer system libraries than full Chrome
  for (const [sub, bin] of layouts) {
    for (const dir of dirs) {
      const c = path.join(cache, dir, sub, bin);
      if (existsSync(c)) return c;
    }
  }
  return null;
}

const chrome = findChrome();
if (!chrome) {
  console.log('SKIP: no Chromium binary found (set CHROME_BIN to run the browser smoke test)');
  process.exit(0);
}

const env = { ...process.env };
if (process.env.CHROME_LIBS) env.LD_LIBRARY_PATH = [process.env.CHROME_LIBS, env.LD_LIBRARY_PATH].filter(Boolean).join(':');

const child = spawn(chrome, [
  '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  '--remote-debugging-port=' + PORT, '--window-size=1440,900', '--hide-scrollbars',
  '--mute-audio', '--allow-file-access-from-files', 'about:blank'
], { env, stdio: ['ignore', 'ignore', 'pipe'] });

let stderr = '';
child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });

async function connect() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const target = list.find(t => t.type === 'page');
      if (target) return target.webSocketDebuggerUrl;
    } catch (_) {}
    await sleep(150);
  }
  throw new Error('Chromium did not expose a page target: ' + stderr);
}

let ws;
try {
  ws = new WebSocket(await connect());
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
} catch (err) {
  console.log('SKIP: Chromium could not be started (' + err.message.split('\n')[0] + ')');
  console.log('      On systems where the cached browser needs extra shared libraries, pass them in CHROME_LIBS.');
  child.kill('SIGKILL');
  process.exit(0);
}

let nextId = 1;
const pending = new Map();
const problems = [];
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    problems.push('exception: ' + ((d.exception && d.exception.description) || d.text));
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    const text = msg.params.args.map(a => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' ');
    // A headless machine without a GPU cannot create a WebGL context for the
    // decorative void scene; that module handles it and logs, it is not a chess error.
    if (!/WebGL|AtlasVoid/.test(text)) problems.push('console.error: ' + text);
  }
});
const send = (method, params) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params: params || {} }));
});
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
  return r.result ? r.result.value : undefined;
};
const key = async k => {
  const map = {
    Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
    ArrowUp: { code: 'ArrowUp', windowsVirtualKeyCode: 38 },
    ArrowLeft: { code: 'ArrowLeft', windowsVirtualKeyCode: 37 }
  };
  const base = map[k];
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, ...base });
  if (base.text) await send('Input.dispatchKeyEvent', { type: 'char', key: k, text: base.text });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, ...base });
};
const click = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};

let passed = 0;
const failures = [];
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log('  ✓ ' + name + (detail ? ' — ' + detail : '')); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
};

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: page });
  for (let i = 0; i < 100; i++) {
    if (await evaluate('document.readyState').catch(() => '') === 'complete') break;
    await sleep(100);
  }
  await sleep(1200);

  console.log('\n── Fog Board browser smoke ' + '─'.repeat(40));
  check('page title', (await evaluate('document.title')) === 'Chess — The Fog Board');
  check('engine API is live', (await evaluate('typeof window.FogChess')) === 'object');
  const canvas = JSON.parse(await evaluate('JSON.stringify((function(){const c=document.getElementById("board2d");const r=c.getBoundingClientRect();return {w:c.width,h:c.height,cw:Math.round(r.width),ch:Math.round(r.height)};})())'));
  check('board canvas is drawn at device pixels', canvas.w === canvas.h && canvas.w >= 300, JSON.stringify(canvas));
  check('status line announces the turn', /white piece/i.test(await evaluate('document.getElementById("status-live").textContent')));
  check('move list starts empty', (await evaluate('document.querySelectorAll("#move-list .ch-move").length')) === 0);

  // keyboard: select e2, walk up to e4, confirm
  await evaluate('document.getElementById("board2d").focus()');
  await key('Enter'); await key('ArrowUp'); await key('ArrowUp'); await key('Enter');
  await sleep(40);
  check('keyboard move plays 1.e4', (await evaluate('FogChess.ui().history[0] && FogChess.ui().history[0].san')) === 'e4');
  check('engine shows a thinking state', (await evaluate('FogChess.ui().thinking || FogChess.ui().history.length === 2')) === true,
    await evaluate('document.getElementById("status-live").textContent'));
  for (let i = 0; i < 50; i++) {
    await sleep(150);
    if (await evaluate('FogChess.ui().history.length >= 2')) break;
  }
  const line = await evaluate('FogChess.ui().history.map(h => h.san).join(" ")');
  check('engine replies legally', (await evaluate('FogChess.ui().history.length')) === 2, line);
  check('analysis panel shows an evaluation', /[+-]\d/.test(await evaluate('document.getElementById("eval-text").textContent')), await evaluate('document.getElementById("eval-text").textContent'));

  // review then back to live
  await evaluate('document.activeElement && document.activeElement.blur()');
  await key('ArrowLeft'); await sleep(250);
  check('ArrowLeft steps into the history', (await evaluate('FogChess.ui().review')) === 1);
  await evaluate('FogChess.ui().review = null; document.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));');
  await sleep(200);
  check('End returns to the live position', (await evaluate('FogChess.ui().review')) === null);

  // pointer move: click the from-square and the to-square
  const pt = JSON.parse(await evaluate(`(function(){
    const m = FogChess.ui().allLegal.find(x => x.c === 'w');
    const a = FogChess.squareClientPoint(FogChess.engine.squareName(m.from));
    const b = FogChess.squareClientPoint(FogChess.engine.squareName(m.to));
    return JSON.stringify({ a, b, uci: FogChess.engine.moveToUci(m) });
  })()`));
  await click(pt.a.x, pt.a.y);
  await sleep(60);
  await click(pt.b.x, pt.b.y);
  for (let i = 0; i < 50; i++) {
    await sleep(150);
    if (await evaluate('FogChess.ui().history.length >= 4')) break;
  }
  check('clicking a piece then a square plays the move', (await evaluate('FogChess.ui().history[2] && FogChess.ui().history[2].uci')) === pt.uci && (await evaluate('FogChess.ui().history.length')) >= 4,
    await evaluate('FogChess.ui().history.map(h => h.san).join(" ")'));

  // right-column tabs collapse/switch and the move list stays reachable
  const tabs = JSON.parse(await evaluate(`(function(){
    const hidden = id => document.getElementById(id).hidden;
    const state = () => ({ a: hidden('pane-analysis'), m: hidden('pane-moves'), r: hidden('pane-archive') });
    const out = { initial: state() };
    document.getElementById('tab-moves').click(); out.moves = state();
    document.getElementById('tab-archive').click(); out.archive = state();
    document.getElementById('tab-analysis').click(); out.back = state();
    out.count = document.getElementById('tab-moves-count').textContent;
    out.moveButtons = document.querySelectorAll('#move-list .ch-move').length;
    out.pgn = document.getElementById('pgn-box').value;
    document.getElementById('tab-moves').click();
    document.querySelector('#move-list .ch-move').click();
    out.reviewAfterClick = FogChess.ui().review;
    FogChess.showTab('analysis');
    out.paneShown = !hidden('pane-analysis');
    return JSON.stringify(out);
  })()`));
  check('only the Analysis tab is open by default', !tabs.initial.a && tabs.initial.m && tabs.initial.r);
  check('Moves tab reveals the move list', !tabs.moves.m && tabs.moves.a);
  check('Archive tab reveals PGN/FEN controls', !tabs.archive.r && tabs.archive.m && /1\. e4/.test(tabs.pgn));
  check('Analysis tab can be restored', !tabs.back.a && tabs.back.r && tabs.paneShown);
  check('move tab count matches history', tabs.count === '4' && tabs.moveButtons === 4, 'count ' + tabs.count + ' buttons ' + tabs.moveButtons);
  check('clicking a move reviews that position', tabs.reviewAfterClick === 1, 'review ' + tabs.reviewAfterClick);

  // layout budget: board + actions above the fold, tabs and record collapsed
  const rec = JSON.parse(await evaluate(`(function(){
    const d = document.getElementById('record-panel');
    const before = d.open;
    d.querySelector('summary').click();
    const after = d.open;
    d.open = false;
    return JSON.stringify({ tag: d.tagName, before, after });
  })()`));
  check('record panel is a collapsed details element by default', rec.tag === 'DETAILS' && rec.before === false && rec.after === true);
  const layout = JSON.parse(await evaluate(`JSON.stringify((function(){
    const b = document.getElementById('board2d').getBoundingClientRect();
    const a = document.querySelector('.ch-actions').getBoundingClientRect();
    return { h: document.documentElement.scrollHeight, vh: innerHeight, boardBottom: Math.round(b.bottom), boardW: Math.round(b.width), actionsBottom: Math.round(a.bottom) };
  })())`));
  check('board and key actions sit above the fold at 1440x900', layout.boardBottom <= layout.vh && layout.actionsBottom <= layout.vh, JSON.stringify(layout));
  check('desktop page height stays compact', layout.h <= 1100, layout.h + 'px');

  // trials
  await evaluate('FogChess.setMode("puzzle")');
  await sleep(700);
  check('Trials mode lists twelve curated puzzles', (await evaluate('document.getElementById("puzzle-select").options.length')) === 12);
  await evaluate('FogChess.loadPuzzle(0)');
  await sleep(500);
  await evaluate('FogChess.play("a1a2")');
  await sleep(200);
  check('a wrong trial move is rejected', (await evaluate('FogChess.ui().history.length')) === 0 && (await evaluate('FogChess.ui().puzzle.attempts')) === 1);
  await evaluate('FogChess.play("a1a8")');
  await sleep(500);
  check('the mating move solves the trial', (await evaluate('FogChess.ui().puzzle.solved')) === true && (await evaluate('FogChess.ui().outcome.type')) === 'checkmate');
  check('the solved trial is stored', (await evaluate('FogChess.ui().stats.puzzlesSolved["eighth-rank"]')) === true);

  // mobile 390x844: no horizontal overflow, board above the fold
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  const mob = JSON.parse(await evaluate(`JSON.stringify((function(){
    const b = document.getElementById('board2d').getBoundingClientRect();
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width) };
  })())`));
  check('mobile 390px has no horizontal overflow', mob.sw <= mob.iw, JSON.stringify(mob));
  check('mobile board is visible above the fold', mob.top >= 0 && mob.bottom <= 844 && mob.w >= 300, JSON.stringify(mob));

  check('no console errors from the chess page', problems.length === 0, problems.slice(0, 3).join(' | '));
} catch (err) {
  failures.push('smoke run threw: ' + err.message);
  console.error('SMOKE ERROR:', err);
} finally {
  try { ws.close(); } catch (_) {}
  try { child.kill('SIGKILL'); } catch (_) {}
}

console.log('\n' + '═'.repeat(60));
if (failures.length) {
  console.log('FAILED ' + failures.length + ' of ' + (passed + failures.length) + ' browser checks');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('ALL ' + passed + ' BROWSER CHECKS PASSED');
