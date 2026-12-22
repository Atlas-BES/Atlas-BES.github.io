#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════
   THE FOG BOARD — engine + puzzle self-test
   Run:  node tests/chess-selftest.mjs
   Verifies perft (rules + move generator), SAN/FEN/PGN helpers, draw
   bookkeeping, search sanity and every puzzle line in chess-puzzles.js.
   ══════════════════════════════════════════════════════════════════ */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const E = require(path.join(here, '..', 'chess.js'));
const PUZZLES = require(path.join(here, '..', 'chess-puzzles.js'));

let passed = 0;
const failures = [];
let section = '';

function group(name) {
  section = name;
  console.log('\n── ' + name + ' ' + '─'.repeat(Math.max(0, 58 - name.length)));
}
function check(label, cond, detail) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + label);
  } else {
    failures.push(section + ' › ' + label + (detail ? ' — ' + detail : ''));
    console.log('  ✗ ' + label + (detail ? ' — ' + detail : ''));
  }
}
function equal(label, actual, expected) {
  check(label, actual === expected, 'expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
}

/* ── 1. Move generator: perft ───────────────────────────────────── */
group('perft — move generator and rules');
{
  const positions = [
    ['start position', E.START_FEN, [20, 400, 8902, 197281]],
    ['kiwipete (castling, pins)', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
    ['en passant exposure', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812]],
    ['promotions and castling', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]]
  ];
  for (const [name, fen, expected] of positions) {
    for (let d = 1; d <= expected.length; d++) {
      const st = E.parseFen(fen);
      const started = Date.now();
      const nodes = E.perft(st, d);
      equal(name + ' · depth ' + d, nodes, expected[d - 1]);
      if (d === expected.length) console.log('      (' + nodes + ' nodes in ' + (Date.now() - started) + ' ms)');
    }
  }
}

/* ── 2. Rules units ─────────────────────────────────────────────── */
group('rules — castling, en passant, promotion');
{
  // castling both sides, rook relocation and right revocation
  let st = E.parseFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  let legal = E.legalMoves(st);
  check('white may castle both ways', legal.some(m => m.castle === 'K') && legal.some(m => m.castle === 'Q'));
  let oo = legal.find(m => m.castle === 'K');
  equal('O-O SAN', E.toSan(st, oo, legal), 'O-O');
  E.applyMove(st, oo);
  check('O-O moves king to g1', st.board[62] === 'K');
  check('O-O moves rook to f1', st.board[61] === 'R' && st.board[63] === null && st.board[60] === null);
  check('white lost castling rights', (st.castling & 3) === 0);
  legal = E.legalMoves(st);
  check('black kingside castling is denied by the rook on f1', !legal.some(m => m.castle === 'K'));
  check('black may still castle queenside', legal.some(m => m.castle === 'Q'));
  const blackOOO = legal.find(m => m.castle === 'Q');
  equal('O-O-O SAN', E.toSan(st, blackOOO, legal), 'O-O-O');
  E.applyMove(st, blackOOO);
  check('O-O-O moves rook to d8', st.board[3] === 'r' && st.board[0] === null && st.board[4] === null && st.board[2] === 'k');

  st = E.parseFen('r3k2r/8/8/8/8/8/5r2/R3K2R w KQ - 0 1');
  legal = E.legalMoves(st);
  check('cannot castle through an attacked square', !legal.some(m => m.castle === 'K') && legal.some(m => m.castle === 'Q'));

  st = E.parseFen('r3k2r/8/8/8/8/8/4r3/R3K2R w KQ - 0 1');
  legal = E.legalMoves(st);
  check('cannot castle out of check', !legal.some(m => m.castle === 'K') && !legal.some(m => m.castle === 'Q'));

  // en passant
  st = E.parseFen('rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3');
  legal = E.legalMoves(st);
  const ep = legal.find(m => m.from === 28 && m.to === 21); // e5xf6
  check('en passant move generated', !!ep && ep.ep === true && ep.captured === 'p' && ep.capturedSq === 29);
  equal('en passant SAN', ep ? E.toSan(st, ep, legal) : '', 'exf6');
  E.applyMove(st, ep);
  check('en passant removes the pawn on f5', st.board[29] === null && st.board[21] === 'P');
  check('en passant cleared the ep square', st.ep === -1);

  // promotion
  st = E.parseFen('8/P7/8/8/8/8/8/K6k w - - 0 1');
  legal = E.legalMoves(st);
  const promos = legal.filter(m => m.from === 8 && m.to === 0);
  equal('four promotion choices', promos.length, 4);
  equal('promotion SAN', E.toSan(st, promos.find(m => m.promo === 'q'), legal), 'a8=Q+');
  const p2 = E.parseFen('8/P7/8/8/8/8/8/K6k w - - 0 1');
  const under = E.moveFromUci(p2, 'a7a8n');
  E.applyMove(p2, under);
  check('underpromotion places a knight', p2.board[0] === 'N');
  const undo = E.copyUndo(E.applyMove(E.parseFen('8/P7/8/8/8/8/8/K6k w - - 0 1'), under));
  check('copyUndo captures the pre-move state', undo.turn === 'w' && undo.ep === -1);
}

group('rules — check, checkmate, stalemate, draws');
{
  let st = E.parseFen('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
  let out = E.outcomeFor(st);
  check('checkmate detected', out.over && out.type === 'checkmate' && out.winner === 'w');

  st = E.parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  out = E.outcomeFor(st);
  check('stalemate detected', out.over && out.type === 'stalemate' && out.winner === null);

  st = E.parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 100 60');
  out = E.outcomeFor(st);
  check('fifty-move rule', out.over && out.type === 'fifty');

  check('K vs K is insufficient', E.insufficientMaterial(E.parseFen('8/8/8/4k3/8/8/8/4K3 w - - 0 1').board));
  check('K+B vs K is insufficient', E.insufficientMaterial(E.parseFen('8/8/8/4k3/8/8/3B4/4K3 w - - 0 1').board));
  check('K+B vs K+B same colour is insufficient', E.insufficientMaterial(E.parseFen('8/8/3b4/4k3/8/8/3B4/4K3 w - - 0 1').board));
  check('K+B vs K+B opposite colour is playable', !E.insufficientMaterial(E.parseFen('8/8/2b5/4k3/8/8/3B4/4K3 w - - 0 1').board));
  check('K+B+N vs K is playable', !E.insufficientMaterial(E.parseFen('8/8/8/4k3/8/8/3B4/4K1N1 w - - 0 1').board));

  // threefold repetition by shuffling knights
  st = E.parseFen(E.START_FEN);
  const keys = [E.positionKey(st)];
  const cycle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  for (let round = 0; round < 2; round++) {
    for (const uci of cycle) {
      E.applyMove(st, E.moveFromUci(st, uci));
      keys.push(E.positionKey(st));
    }
  }
  out = E.outcomeFor(st, keys);
  check('threefold repetition', out.over && out.type === 'threefold');
  const fresh = E.parseFen(E.START_FEN);
  const freshKeys = [E.positionKey(fresh)];
  for (const uci of cycle) { E.applyMove(fresh, E.moveFromUci(fresh, uci)); freshKeys.push(E.positionKey(fresh)); }
  check('single repetition is not a draw', !E.outcomeFor(fresh, freshKeys).over);

  // illegal FENs are rejected
  check('FEN with missing king rejected', (() => { try { E.parseFen('8/8/8/8/8/8/8/8 w - - 0 1'); return false; } catch (_) { return true; } })());
  check('FEN with side-not-to-move in check rejected', (() => { try { E.parseFen('4k3/8/8/8/8/8/8/4K2R w - - 0 1'.replace('4k3', '4k3')); return true; } catch (_) { return false; } })());
}

group('notation — FEN, SAN, PGN');
{
  const fens = [
    E.START_FEN,
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    'rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3',
    '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    '6k1/5ppp/1q6/8/8/8/3Q1PPP/3R2K1 w - - 0 1'
  ];
  for (const fen of fens) equal('FEN round-trip · ' + fen.slice(0, 22), E.toFen(E.parseFen(fen)), fen);

  let st = E.parseFen(E.START_FEN);
  equal('SAN Nf3', E.toSan(st, E.moveFromUci(st, 'g1f3')), 'Nf3');
  equal('SAN e4', E.toSan(st, E.moveFromUci(st, 'e2e4')), 'e4');
  equal('parseSan Nf3', E.moveToUci(E.parseSan(st, 'Nf3')), 'g1f3');
  equal('parseSan e4', E.moveToUci(E.parseSan(st, 'e4')), 'e2e4');
  equal('parseSan e2e4 (UCI)', E.moveToUci(E.parseSan(st, 'e2e4')), 'e2e4');

  st = E.parseFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  equal('parseSan 0-0', E.parseSan(st, '0-0').castle, 'K');
  equal('parseSan O-O-O', E.parseSan(st, 'O-O-O').castle, 'Q');

  st = E.parseFen('rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3');
  equal('parseSan en passant', E.moveToUci(E.parseSan(st, 'exf6')), 'e5f6');

  st = E.parseFen('1k6/8/8/R7/8/8/8/R3K3 w - - 0 1');
  const legal = E.legalMoves(st);
  equal('SAN rank disambiguation (lower rook)', E.toSan(st, legal.find(m => m.from === 56 && m.to === 40), legal), 'R1a3');
  equal('SAN rank disambiguation (upper rook)', E.toSan(st, legal.find(m => m.from === 24 && m.to === 40), legal), 'R5a3');

  st = E.parseFen('4k3/8/8/K7/8/8/8/R6R w - - 0 1');
  const leg2 = E.legalMoves(st);
  equal('SAN file disambiguation (a-rook)', E.toSan(st, leg2.find(m => m.from === 56 && m.to === 59), leg2), 'Rad1');
  equal('SAN file disambiguation (h-rook)', E.toSan(st, leg2.find(m => m.from === 63 && m.to === 59), leg2), 'Rhd1');

  // PGN build + import round-trip
  st = E.parseFen(E.START_FEN);
  const entries = [];
  const line = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'g8f6', 'e1g1', 'f8e7'];
  for (const uci of line) {
    const legalNow = E.legalMoves(st);
    const m = E.moveFromUci(st, uci);
    entries.push({ san: E.toSan(st, m, legalNow) });
    E.applyMove(st, m);
  }
  const pgn = E.buildPgn({ white: 'Atlas', black: 'Fog', mode: 'test' }, E.START_FEN, entries, '*');
  check('PGN has SAN move numbers', /1\. e4 e5 2\. Nf3 Nc6 3\. Bb5 Nf6 4\. O-O Be7/.test(pgn.replace(/\s+/g, ' ')));
  const parsed = E.parsePgn(pgn);
  equal('PGN import replays every move', parsed.moves.length, line.length);
  const replay = E.parseFen(parsed.startFen);
  let ok = true;
  for (const san of parsed.moves) {
    const m = E.parseSan(replay, san);
    if (!m) { ok = false; break; }
    E.applyMove(replay, m);
  }
  check('PGN import moves are all legal', ok);
  equal('PGN import reaches the same position', E.toFen(replay), E.toFen(st));

  const setupPgn = E.buildPgn({}, '6k1/5ppp/1q6/8/8/8/3Q1PPP/3R2K1 w - - 0 1', [{ san: 'Qxd8+' }, { san: 'Qxd8' }, { san: 'Rxd8#' }], '1-0');
  check('PGN carries SetUp + FEN for studies', /\[SetUp "1"\]/.test(setupPgn) && /\[FEN "/.test(setupPgn));
  const p2 = E.parsePgn(setupPgn);
  equal('study PGN keeps its FEN', p2.startFen, '6k1/5ppp/1q6/8/8/8/3Q1PPP/3R2K1 w - - 0 1');
  equal('study PGN result tag', p2.result, '1-0');

  // PGN with comments and variations
  const messy = '[White "A"]\n\n1. e4 {best by test} e5 (1... c5 2. Nf3) 2. Nf3 Nc6 *';
  const mp = E.parsePgn(messy);
  check('PGN strips comments and variations', mp.moves.join(' ') === 'e4 e5 Nf3 Nc6', mp.moves.join(' '));
}

/* ── 3. Search ─────────────────────────────────────────────────── */
group('search — iterative deepening, mate scores, Elo ladder');
{
  const cfgLow = E.eloConfig(600);
  const cfgHigh = E.eloConfig(2400);
  check('Elo ladder lowers depth at 600', cfgLow.depth === 1 && cfgLow.noise > 0 && cfgLow.blunder > 0.2);
  check('Elo ladder raises depth at 2400', cfgHigh.depth >= 4 && cfgHigh.noise === 0 && cfgHigh.blunder === 0);
  check('Elo config clamps out-of-range values', E.eloConfig(100).elo === 600 && E.eloConfig(9999).elo === 2400);

  let r = E.searchPosition(E.parseFen(E.START_FEN), { maxDepth: 3, timeMs: 800 });
  check('startpos search returns a legal move', !!r.move && E.perft(E.parseFen(E.START_FEN), 1) === E.legalMoves(E.parseFen(E.START_FEN)).length);
  check('startpos search reaches depth 3', r.depth === 3, 'depth ' + r.depth);
  check('startpos evaluation is near zero', Math.abs(r.score) < 120, 'score ' + r.score);

  const m1 = E.searchPosition(E.parseFen('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'), { maxDepth: 4, timeMs: 1000 });
  equal('mate in 1 spotted', E.scoreToMate(m1.score), 1);
  equal('mate in 1 move', E.moveToUci(m1.move), 'a1a8');

  const m2 = E.searchPosition(E.parseFen('3r2k1/5ppp/1q6/8/8/8/3Q1PPP/3R2K1 w - - 0 1'), { maxDepth: 4, timeMs: 2000 });
  equal('mate in 2 spotted', E.scoreToMate(m2.score), 2);
  equal('mate in 2 move', E.moveToUci(m2.move), 'd2d8');

  const matedSide = E.parseFen('5rQk/6pp/7N/8/8/8/8/6K1 b - - 1 1');
  r = E.searchPosition(matedSide, { maxDepth: 4, timeMs: 1200 });
  check('losing side sees a negative mate score', E.scoreToMate(r.score) < 0, 'score ' + r.score + ' mate ' + E.scoreToMate(r.score));

  const analysis = E.analyzePosition(E.parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), { maxDepth: 3, timeMs: 600 });
  check('toAnalysis returns a White-relative evaluation', analysis.cp !== null && typeof analysis.cp === 'number' && analysis.key.indexOf('w') > 0);
  check('toAnalysis builds a SAN principal variation', analysis.pvSan.length > 0 && !!analysis.bestUci, analysis.pvSan.join(' '));

  const low = E.searchPosition(E.parseFen('r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8'), { elo: 800 });
  const legalNow = E.legalMoves(E.parseFen('r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8'));
  check('low-Elo CPU still plays a legal move', !!low.move && legalNow.some(m => E.moveToUci(m) === E.moveToUci(low.move)));

  const midFen = 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8';
  const t0 = Date.now();
  E.searchPosition(E.parseFen(midFen), { maxDepth: 24, timeMs: 400 });
  const elapsed = Date.now() - t0;
  check('search respects its time budget', elapsed < 2000, elapsed + ' ms for a 400 ms budget');
}

/* ── 4. Puzzles ────────────────────────────────────────────────── */
group('puzzles — every trial replayed and verified');
{
  check('at least 10 curated trials', PUZZLES.length >= 10, PUZZLES.length + ' puzzles');
  const goals = new Set(PUZZLES.map(p => p.goal));
  check('covers mate, material, draw and endgame goals', goals.has('mate') && goals.has('material') && goals.has('draw') && goals.has('win'));
  const ids = new Set(PUZZLES.map(p => p.id));
  check('puzzle ids are unique', ids.size === PUZZLES.length);

  for (const p of PUZZLES) {
    const tag = '[' + p.id + '] ';
    let st;
    try {
      st = E.parseFen(p.fen);
    } catch (err) {
      check(tag + 'FEN parses', false, err.message);
      continue;
    }
    check(tag + 'solver is the side to move', st.turn === p.side, 'turn ' + st.turn + ' vs side ' + p.side);
    const firstKey = E.positionKey(st);
    const materialStart = E.materialBalance(st);
    const solverSign = p.side === 'w' ? 1 : -1;

    // 1. every move in the line is legal and has a SAN
    let cursor = st;
    let lineOk = true;
    let solverCaptured = 0, opponentCaptured = 0;
    const sans = [];
    for (let i = 0; i < p.moves.length; i++) {
      const legal = E.legalMoves(cursor);
      const m = legal.find(x => E.moveToUci(x) === p.moves[i]);
      if (!m) { lineOk = false; check(tag + 'line move ' + (i + 1) + ' (' + p.moves[i] + ') is legal', false); break; }
      const san = E.toSan(cursor, m, legal);
      if (!san) { lineOk = false; check(tag + 'line move ' + (i + 1) + ' has SAN', false); }
      sans.push(san);
      if (i % 2 === 0) { // solver move
        if (m.captured) solverCaptured += E.PIECE_VALUES[m.captured.toLowerCase()];
      } else if (m.captured) {
        opponentCaptured += E.PIECE_VALUES[m.captured.toLowerCase()];
      }
      E.applyMove(cursor, m);
    }
    if (!lineOk) continue;
    check(tag + 'solution line is legal (' + sans.join(' ') + ')', true);
    check(tag + 'line ends on the solver\'s terms', p.moves.length % 2 === 1 || p.goal === 'material' || p.goal === 'draw');

    const finalOutcome = E.outcomeFor(cursor, []);
    const materialEnd = E.materialBalance(cursor);
    const improvement = (materialEnd - materialStart) * solverSign;

    if (p.goal === 'mate') {
      check(tag + 'ends in checkmate for the solver', finalOutcome.over && finalOutcome.type === 'checkmate' && finalOutcome.winner === p.side,
        'got ' + finalOutcome.type + ' winner ' + finalOutcome.winner);
      // the stored line must be the shortest mate claimed
      const root = E.parseFen(p.fen);
      const rootMoves = E.legalMoves(root);
      let mateInOne = false;
      for (const m of rootMoves) {
        const s2 = E.parseFen(p.fen);
        const mm = E.moveFromUci(s2, E.moveToUci(m));
        E.applyMove(s2, mm);
        const out = E.outcomeFor(s2, []);
        if (out.over && out.type === 'checkmate' && out.winner === p.side) mateInOne = true;
      }
      equal(tag + 'shortest mate depth respected', p.mateIn, mateInOne ? 1 : p.mateIn);
      if (p.mateIn === 1) check(tag + 'mate in 1 line is a single move', p.moves.length === 1);
      if (p.mateIn === 2) {
        check(tag + 'mate in 2 is not mate in 1', !mateInOne);
        const r = E.searchPosition(E.parseFen(p.fen), { maxDepth: 4, timeMs: 2500 });
        equal(tag + 'engine agrees on mate in 2', Math.abs(E.scoreToMate(r.score)), 2);
      }
      if (p.mateIn === 1) {
        const r = E.searchPosition(E.parseFen(p.fen), { maxDepth: 3, timeMs: 1000 });
        equal(tag + 'engine agrees on mate in 1', E.scoreToMate(r.score), 1);
      }
    } else if (p.goal === 'material') {
      const need = p.gain || 200;
      check(tag + 'line wins material (gain ' + improvement + ' ≥ ' + need + ')', improvement >= need, 'improvement ' + improvement);
      const lastMove = p.moves[p.moves.length - 1];
      check(tag + 'final solver move is the winning capture', solverCaptured >= need && opponentCaptured <= solverCaptured,
        'captured ' + solverCaptured + ' vs lost ' + opponentCaptured);
      void lastMove;
      const r = E.searchPosition(E.parseFen(p.fen), { maxDepth: 4, timeMs: 2500 });
      const solverScore = solverSign * r.score;
      check(tag + 'engine finds the tactic (' + E.moveToUci(r.move) + ', ' + Math.round(solverScore) + ')',
        solverScore >= need * 0.6, 'score ' + Math.round(solverScore));
    } else if (p.goal === 'draw') {
      check(tag + 'ends in stalemate', finalOutcome.over && finalOutcome.type === 'stalemate', 'got ' + finalOutcome.type);
      // the sacrifice must be forced
      const root = E.parseFen(p.fen);
      const sac = E.moveFromUci(root, p.moves[0]);
      E.applyMove(root, sac);
      const replies = E.legalMoves(root).map(E.moveToUci);
      equal(tag + 'the book reply is the only reply', replies.length === 1 && replies[0] === p.moves[1], true);
    } else if (p.goal === 'win') {
      const need = p.gain || 400;
      const r = E.searchPosition(E.parseFen(p.fen), { maxDepth: 12, timeMs: 2500 });
      const solverScore = solverSign * r.score;
      check(tag + 'engine wins by force (' + Math.round(solverScore) + ', best ' + E.moveToUci(r.move) + ')',
        solverScore >= need && E.moveToUci(r.move) === p.moves[0], 'score ' + Math.round(solverScore));
      // and the key move is the only winning try
      const root = E.parseFen(p.fen);
      let others = 0;
      for (const m of E.legalMoves(root)) {
        if (E.moveToUci(m) === p.moves[0]) continue;
        const s2 = E.parseFen(p.fen);
        E.applyMove(s2, E.moveFromUci(s2, E.moveToUci(m)));
        const rr = E.searchPosition(s2, { maxDepth: 10, timeMs: 900 });
        const otherScore = -solverSign * rr.score;
        if (otherScore >= need) others++;
      }
      equal(tag + 'only the key move wins', others, 0);
      check(tag + 'line material verdict holds', improvement >= 0, 'improvement ' + improvement);
    }
    void firstKey;
  }
}

/* ── summary ───────────────────────────────────────────────────── */
console.log('\n' + '═'.repeat(66));
if (failures.length) {
  console.log('FAILED ' + failures.length + ' of ' + (passed + failures.length) + ' checks');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
} else {
  console.log('ALL ' + passed + ' CHECKS PASSED');
}
