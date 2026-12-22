/* ══════════════════════════════════════════════════════════════════
   THE FOG BOARD — chess engine + interface
   Vanilla JS, no dependencies, no build step. Works from file:// and
   from any static server.

   Part I   — engine (pure): board, rules, SAN/FEN/PGN, evaluation,
              iterative deepening negamax (alpha-beta + quiescence).
   Part II  — interface: canvas renderer (2D + perspective), controls,
              analysis, puzzles, clocks, stats.
   ══════════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  const IS_NODE = typeof module !== 'undefined' && typeof module.exports !== 'undefined';
  const PUZZLES = IS_NODE
    ? require('./chess-puzzles.js')
    : ((typeof window !== 'undefined' && window.CHESS_PUZZLES) || []);

  /* ══════════════════════════════════════════════════════════════
     PART I · ENGINE
     ══════════════════════════════════════════════════════════════ */

  const FILES = 'abcdefgh';
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const MATE_SCORE = 100000;
  const MATE_THRESHOLD = 90000;
  const INF = Infinity;
  const PROMO_CHOICES = ['q', 'r', 'b', 'n'];
  const PIECE_VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const PIECE_GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  const CASTLE = { WK: 1, WQ: 2, BK: 4, BQ: 8 };
  const CASTLE_BITS = { K: CASTLE.WK, Q: CASTLE.WQ, k: CASTLE.BK, q: CASTLE.BQ };

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const otherColor = c => (c === 'w' ? 'b' : 'w');
  const isWhitePiece = p => p === p.toUpperCase();
  const squareName = sq => FILES[sq & 7] + (8 - (sq >> 3));
  const squareIndex = name => (8 - Number(name[1])) * 8 + FILES.indexOf(name[0]);

  /* ── Precomputed geometry ─────────────────────────────────────── */
  const RAY_DIRS = [[-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1]];
  const KNIGHT_TARGETS = new Array(64);
  const KING_TARGETS = new Array(64);
  const RAYS = new Array(64);

  (function buildGeometry() {
    const knightDeltas = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
    const inside = (rr, cc) => rr >= 0 && rr < 8 && cc >= 0 && cc < 8;
    for (let sq = 0; sq < 64; sq++) {
      const r = sq >> 3, c = sq & 7;
      const targets = deltas => deltas.filter(d => inside(r + d[0], c + d[1])).map(d => (r + d[0]) * 8 + c + d[1]);
      KNIGHT_TARGETS[sq] = targets(knightDeltas);
      KING_TARGETS[sq] = targets(RAY_DIRS);
      RAYS[sq] = RAY_DIRS.map(d => {
        const ray = [];
        for (let rr = r + d[0], cc = c + d[1]; inside(rr, cc); rr += d[0], cc += d[1]) ray.push(rr * 8 + cc);
        return ray;
      });
    }
  })();

  const CASTLE_RIGHT_MASK = new Array(64).fill(15);
  CASTLE_RIGHT_MASK[56] &= ~CASTLE.WQ; // a1
  CASTLE_RIGHT_MASK[63] &= ~CASTLE.WK; // h1
  CASTLE_RIGHT_MASK[0] &= ~CASTLE.BQ;  // a8
  CASTLE_RIGHT_MASK[7] &= ~CASTLE.BK;  // h8

  /* ── State ────────────────────────────────────────────────────── */
  function newChessState() { return parseFen(START_FEN); }

  function cloneState(st) {
    return {
      board: st.board.slice(),
      turn: st.turn,
      castling: st.castling,
      ep: st.ep,
      halfmove: st.halfmove,
      fullmove: st.fullmove
    };
  }

  function parseFen(fen) {
    if (typeof fen !== 'string') throw new Error('FEN must be text');
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 2) throw new Error('FEN needs at least a board and a side to move');
    const rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('FEN must describe 8 ranks');
    const board = new Array(64).fill(null);
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (ch >= '1' && ch <= '8') c += Number(ch);
        else if ('pnbrqkPNBRQK'.includes(ch)) {
          if (c > 7) throw new Error('FEN rank ' + (8 - r) + ' is too long');
          board[r * 8 + c++] = ch;
        } else throw new Error('Unexpected FEN character "' + ch + '"');
      }
      if (c !== 8) throw new Error('FEN rank ' + (8 - r) + ' does not cover 8 files');
    }
    const turn = parts[1];
    if (turn !== 'w' && turn !== 'b') throw new Error('FEN side to move must be w or b');

    let castling = 0;
    for (const ch of parts[2] || '-') {
      if (ch === '-') continue;
      if (!CASTLE_BITS[ch]) throw new Error('Bad FEN castling field');
      castling |= CASTLE_BITS[ch];
    }
    if ((castling & CASTLE.WK) && (board[60] !== 'K' || board[63] !== 'R')) castling &= ~CASTLE.WK;
    if ((castling & CASTLE.WQ) && (board[60] !== 'K' || board[56] !== 'R')) castling &= ~CASTLE.WQ;
    if ((castling & CASTLE.BK) && (board[4] !== 'k' || board[7] !== 'r')) castling &= ~CASTLE.BK;
    if ((castling & CASTLE.BQ) && (board[4] !== 'k' || board[0] !== 'r')) castling &= ~CASTLE.BQ;

    let ep = -1;
    const epField = parts[3] || '-';
    if (epField !== '-') {
      if (!/^[a-h][1-8]$/.test(epField)) throw new Error('Bad FEN en passant square');
      ep = squareIndex(epField);
      if ((ep >> 3) !== (turn === 'w' ? 2 : 5)) ep = -1;
    }
    const halfmove = parts[4] !== undefined ? Math.max(0, parseInt(parts[4], 10) || 0) : 0;
    const fullmove = parts[5] !== undefined ? Math.max(1, parseInt(parts[5], 10) || 1) : 1;

    let wk = 0, bk = 0;
    for (const p of board) { if (p === 'K') wk++; else if (p === 'k') bk++; }
    if (wk !== 1 || bk !== 1) throw new Error('FEN must contain exactly one king per side');

    const st = { board, turn, castling, ep, halfmove, fullmove };
    if (isAttacked(board, findKing(board, otherColor(turn)), turn)) throw new Error('Illegal FEN: the side not to move is in check');
    return st;
  }

  function toFen(st) {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let row = '', gap = 0;
      for (let c = 0; c < 8; c++) {
        const p = st.board[r * 8 + c];
        if (p) { if (gap) { row += gap; gap = 0; } row += p; } else gap++;
      }
      rows.push(row + (gap || ''));
    }
    const cast = (st.castling & CASTLE.WK ? 'K' : '') + (st.castling & CASTLE.WQ ? 'Q' : '') +
      (st.castling & CASTLE.BK ? 'k' : '') + (st.castling & CASTLE.BQ ? 'q' : '');
    return rows.join('/') + ' ' + st.turn + ' ' + (cast || '-') + ' ' +
      (st.ep >= 0 ? squareName(st.ep) : '-') + ' ' + st.halfmove + ' ' + st.fullmove;
  }

  /* ── Attacks ──────────────────────────────────────────────────── */
  function findKing(board, color) {
    const king = color === 'w' ? 'K' : 'k';
    for (let i = 0; i < 64; i++) if (board[i] === king) return i;
    return -1;
  }

  function isAttacked(board, sq, by) {
    if (sq < 0) return false;
    const r = sq >> 3, c = sq & 7;
    const pawnChar = by === 'w' ? 'P' : 'p';
    const pr = by === 'w' ? r + 1 : r - 1;
    if (pr >= 0 && pr < 8) {
      const base = pr * 8;
      if (c > 0 && board[base + c - 1] === pawnChar) return true;
      if (c < 7 && board[base + c + 1] === pawnChar) return true;
    }
    const knightChar = by === 'w' ? 'N' : 'n';
    const kn = KNIGHT_TARGETS[sq];
    for (let i = 0; i < kn.length; i++) if (board[kn[i]] === knightChar) return true;
    const kingChar = by === 'w' ? 'K' : 'k';
    const kg = KING_TARGETS[sq];
    for (let i = 0; i < kg.length; i++) if (board[kg[i]] === kingChar) return true;
    const rookChar = by === 'w' ? 'R' : 'r';
    const bishopChar = by === 'w' ? 'B' : 'b';
    const queenChar = by === 'w' ? 'Q' : 'q';
    const rays = RAYS[sq];
    for (let d = 0; d < 8; d++) {
      const ray = rays[d];
      const orthogonal = (d & 1) === 0;
      for (let i = 0; i < ray.length; i++) {
        const p = board[ray[i]];
        if (!p) continue;
        if (orthogonal) {
          if (p === rookChar || p === queenChar) return true;
        } else if (p === bishopChar || p === queenChar) return true;
        break;
      }
    }
    return false;
  }

  function inCheck(st, color) {
    color = color || st.turn;
    const k = findKing(st.board, color);
    if (k < 0) return false;
    return isAttacked(st.board, k, otherColor(color));
  }

  /* ── Move generation ──────────────────────────────────────────── */
  function makeMove(from, to, type, color, captured, capturedSq, promo, ep, castle) {
    return {
      from, to, t: type, c: color,
      captured: captured || null,
      capturedSq: capturedSq === undefined ? -1 : capturedSq,
      promo: promo || null,
      ep: !!ep,
      castle: castle || null
    };
  }

  function generatePseudoMoves(st, color) {
    const b = st.board, moves = [];
    const white = color === 'w';
    const promoRow = white ? 0 : 7;
    const pushPromos = (from, to, captured) => {
      for (let i = 0; i < PROMO_CHOICES.length; i++) {
        moves.push(makeMove(from, to, 'p', color, captured || null, captured ? to : -1, PROMO_CHOICES[i], false, null));
      }
    };
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (!p || isWhitePiece(p) !== white) continue;
      const r = sq >> 3, c = sq & 7, t = p.toLowerCase();
      if (t === 'p') {
        const dir = white ? -8 : 8;
        const one = sq + dir;
        if (one >= 0 && one < 64 && !b[one]) {
          if ((one >> 3) === promoRow) pushPromos(sq, one, null);
          else {
            moves.push(makeMove(sq, one, 'p', color, null, -1, null, false, null));
            if (r === (white ? 6 : 1) && !b[sq + dir * 2]) moves.push(makeMove(sq, sq + dir * 2, 'p', color, null, -1, null, false, null));
          }
        }
        const tr = r + (white ? -1 : 1);
        if (tr < 0 || tr > 7) continue;
        for (let side = -1; side <= 1; side += 2) {
          const tc = c + side;
          if (tc < 0 || tc > 7) continue;
          const to = tr * 8 + tc, target = b[to];
          if (target) {
            if (isWhitePiece(target) === white) continue;
            if (tr === promoRow) pushPromos(sq, to, target);
            else moves.push(makeMove(sq, to, 'p', color, target, to, null, false, null));
          } else if (to === st.ep) {
            const capSq = r * 8 + tc, capPawn = b[capSq];
            if (capPawn && capPawn.toLowerCase() === 'p' && isWhitePiece(capPawn) !== white) {
              moves.push(makeMove(sq, to, 'p', color, capPawn, capSq, null, true, null));
            }
          }
        }
      } else if (t === 'n' || t === 'k') {
        const targets = t === 'n' ? KNIGHT_TARGETS[sq] : KING_TARGETS[sq];
        for (let i = 0; i < targets.length; i++) {
          const to = targets[i], target = b[to];
          if (target && isWhitePiece(target) === white) continue;
          moves.push(makeMove(sq, to, t, color, target, target ? to : -1, null, false, null));
        }
        if (t === 'k' && sq === (white ? 60 : 4)) {
          const row = white ? 56 : 0, enemy = white ? 'b' : 'w', rook = white ? 'R' : 'r';
          const kBit = white ? CASTLE.WK : CASTLE.BK, qBit = white ? CASTLE.WQ : CASTLE.BQ;
          if ((st.castling & kBit) && !b[row + 5] && !b[row + 6] && b[row + 7] === rook &&
              !isAttacked(b, row + 4, enemy) && !isAttacked(b, row + 5, enemy) && !isAttacked(b, row + 6, enemy)) {
            moves.push(makeMove(sq, row + 6, 'k', color, null, -1, null, false, 'K'));
          }
          if ((st.castling & qBit) && !b[row + 1] && !b[row + 2] && !b[row + 3] && b[row] === rook &&
              !isAttacked(b, row + 4, enemy) && !isAttacked(b, row + 3, enemy) && !isAttacked(b, row + 2, enemy)) {
            moves.push(makeMove(sq, row + 2, 'k', color, null, -1, null, false, 'Q'));
          }
        }
      } else {
        const rays = RAYS[sq];
        for (let d = 0; d < 8; d++) {
          const diagonal = (d & 1) === 1;
          if (t === 'b' && !diagonal) continue;
          if (t === 'r' && diagonal) continue;
          const ray = rays[d];
          for (let i = 0; i < ray.length; i++) {
            const to = ray[i], target = b[to];
            if (!target) { moves.push(makeMove(sq, to, t, color, null, -1, null, false, null)); continue; }
            if (isWhitePiece(target) !== white) moves.push(makeMove(sq, to, t, color, target, to, null, false, null));
            break;
          }
        }
      }
    }
    return moves;
  }

  function legalMoves(st, color, keep) {
    color = color || st.turn;
    const kingSq = findKing(st.board, color), enemy = otherColor(color);
    const pseudo = generatePseudoMoves(st, color), out = [];
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      if (keep && !keep(m)) continue;
      const undo = applyMove(st, m);
      const ks = m.t === 'k' ? m.to : kingSq;
      const illegal = ks < 0 || isAttacked(st.board, ks, enemy);
      undoMove(st, m, undo);
      if (!illegal) out.push(m);
    }
    return out;
  }

  /* Undo records are pooled: applyMove/undoMove are strictly LIFO during
     search, so nothing is allocated per node. The interface copies a
     record (`copyUndo`) when it needs to keep one for the move history. */
  const UNDO_POOL = [];
  let undoDepth = 0;
  const newUndo = () => ({ turn: 'w', castling: 0, ep: -1, halfmove: 0, fullmove: 1, capturedPiece: null, capturedSq: -1 });
  for (let i = 0; i < 256; i++) UNDO_POOL.push(newUndo());

  function resetUndoPool() { undoDepth = 0; }

  function copyUndo(u) {
    return {
      turn: u.turn, castling: u.castling, ep: u.ep,
      halfmove: u.halfmove, fullmove: u.fullmove,
      capturedPiece: u.capturedPiece, capturedSq: u.capturedSq
    };
  }

  function applyMove(st, m) {
    const b = st.board;
    if (undoDepth >= UNDO_POOL.length) UNDO_POOL.push(newUndo());
    const undo = UNDO_POOL[undoDepth++];
    undo.turn = st.turn; undo.castling = st.castling; undo.ep = st.ep;
    undo.halfmove = st.halfmove; undo.fullmove = st.fullmove;
    undo.capturedPiece = null; undo.capturedSq = -1;
    const piece = b[m.from];
    if (m.ep) {
      undo.capturedPiece = b[m.capturedSq]; undo.capturedSq = m.capturedSq;
      b[m.capturedSq] = null;
    } else if (b[m.to]) {
      undo.capturedPiece = b[m.to]; undo.capturedSq = m.to;
    }
    b[m.from] = null;
    b[m.to] = m.promo ? (m.c === 'w' ? m.promo.toUpperCase() : m.promo) : piece;

    const row = m.c === 'w' ? 56 : 0;
    if (m.castle === 'K') { b[row + 5] = b[row + 7]; b[row + 7] = null; }
    else if (m.castle === 'Q') { b[row + 3] = b[row]; b[row] = null; }

    let rights = st.castling & CASTLE_RIGHT_MASK[m.from] & CASTLE_RIGHT_MASK[m.to];
    if (m.t === 'k') rights &= m.c === 'w' ? ~(CASTLE.WK | CASTLE.WQ) : ~(CASTLE.BK | CASTLE.BQ);
    st.castling = rights;
    st.ep = m.t === 'p' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) >> 1 : -1;
    st.halfmove = (m.t === 'p' || undo.capturedPiece) ? 0 : st.halfmove + 1;
    if (m.c === 'b') st.fullmove++;
    st.turn = otherColor(m.c);
    return undo;
  }

  function undoMove(st, m, undo) {
    const b = st.board;
    b[m.from] = m.promo ? (m.c === 'w' ? 'P' : 'p') : b[m.to];
    b[m.to] = null;
    if (undo.capturedSq >= 0) b[undo.capturedSq] = undo.capturedPiece;
    const row = m.c === 'w' ? 56 : 0;
    if (m.castle === 'K') { b[row + 7] = b[row + 5]; b[row + 5] = null; }
    else if (m.castle === 'Q') { b[row] = b[row + 3]; b[row + 3] = null; }
    st.turn = undo.turn; st.castling = undo.castling; st.ep = undo.ep;
    st.halfmove = undo.halfmove; st.fullmove = undo.fullmove;
    undoDepth = Math.max(0, undoDepth - 1);
  }

  function moveToUci(m) {
    return squareName(m.from) + squareName(m.to) + (m.promo || '');
  }

  function moveFromUci(st, uci) {
    const text = String(uci || '').trim().toLowerCase();
    const legal = legalMoves(st, st.turn);
    for (let i = 0; i < legal.length; i++) {
      if (moveToUci(legal[i]) === text) return legal[i];
    }
    return null;
  }

  /* ── Perft ────────────────────────────────────────────────────── */
  function perft(st, depth) {
    if (depth <= 0) return 1;
    const moves = legalMoves(st, st.turn);
    if (depth === 1) return moves.length;
    let total = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const undo = applyMove(st, m);
      total += perft(st, depth - 1);
      undoMove(st, m, undo);
    }
    return total;
  }

  /* ── SAN ──────────────────────────────────────────────────────── */
  function checkSuffix(st, m) {
    const undo = applyMove(st, m);
    const opp = st.turn;
    const suffix = inCheck(st, opp) ? (legalMoves(st, opp).length ? '+' : '#') : '';
    undoMove(st, m, undo);
    return suffix;
  }

  function toSan(st, m, legal) {
    const moves = legal || legalMoves(st, st.turn);
    if (m.castle === 'K') return 'O-O' + checkSuffix(st, m);
    if (m.castle === 'Q') return 'O-O-O' + checkSuffix(st, m);
    const capture = !!m.captured;
    let san = '';
    if (m.t === 'p') {
      if (capture) san += FILES[m.from & 7] + 'x';
      san += squareName(m.to);
      if (m.promo) san += '=' + m.promo.toUpperCase();
    } else {
      san += m.t.toUpperCase();
      let sameFile = false, sameRank = false, ambiguous = false;
      for (let i = 0; i < moves.length; i++) {
        const o = moves[i];
        if (o === m || o.from === m.from || o.t !== m.t || o.to !== m.to) continue;
        ambiguous = true;
        if ((o.from & 7) === (m.from & 7)) sameFile = true;
        if ((o.from >> 3) === (m.from >> 3)) sameRank = true;
      }
      if (ambiguous) {
        if (!sameFile) san += FILES[m.from & 7];
        else if (!sameRank) san += String(8 - (m.from >> 3));
        else san += squareName(m.from);
      }
      if (capture) san += 'x';
      san += squareName(m.to);
    }
    return san + checkSuffix(st, m);
  }

  function parseSan(st, text) {
    if (!text) return null;
    const legal = legalMoves(st, st.turn);
    let s = String(text).trim().replace(/\{[^}]*\}/g, '').replace(/[!?]+/g, '')
      .replace(/\$\d+/g, '').replace(/[+#]+$/g, '').replace(/e\.p\.?$/i, '').trim();
    if (/^[a-h][1-8][a-h][1-8][qrbnQRBN]?$/.test(s)) {
      const uci = s.toLowerCase();
      return legal.find(mv => moveToUci(mv) === uci) || null;
    }
    s = s.replace(/0-0-0/g, 'O-O-O').replace(/0-0/g, 'O-O')
      .replace(/o-o-o/gi, 'O-O-O').replace(/o-o/gi, 'O-O');
    if (s === 'O-O-O') return legal.find(mv => mv.castle === 'Q') || null;
    if (s === 'O-O') return legal.find(mv => mv.castle === 'K') || null;
    const m = /^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([QRBNqrbn]))?$/.exec(s);
    if (!m) return null;
    const type = m[1] ? m[1].toLowerCase() : 'p';
    const fileHint = m[2] || '', rankHint = m[3] || '';
    const to = squareIndex(m[4]);
    const promo = m[5] ? m[5].toLowerCase() : '';
    const cands = legal.filter(mv =>
      mv.t === type && mv.to === to &&
      (!fileHint || FILES[mv.from & 7] === fileHint) &&
      (!rankHint || String(8 - (mv.from >> 3)) === rankHint) &&
      (!promo || mv.promo === promo)
    );
    if (cands.length === 1) return cands[0];
    if (cands.length > 1) return cands.find(mv => !promo || mv.promo === promo) || cands[0];
    return null;
  }

  /* ── Repetition, draws ────────────────────────────────────────── */
  function epKey(st) {
    if (st.ep < 0) return '-';
    const white = st.turn === 'w';
    const epRow = st.ep >> 3, epCol = st.ep & 7;
    const fromRow = white ? epRow + 1 : epRow - 1;
    const pawn = white ? 'P' : 'p';
    if (fromRow < 0 || fromRow > 7) return '-';
    for (let dc = -1; dc <= 1; dc += 2) {
      const c = epCol + dc;
      if (c >= 0 && c <= 7 && st.board[fromRow * 8 + c] === pawn) return squareName(st.ep);
    }
    return '-';
  }

  function positionKey(st) {
    let board = '';
    for (let i = 0; i < 64; i++) board += st.board[i] || '.';
    return board + ' ' + st.turn + ' ' + st.castling + ' ' + epKey(st);
  }

  function insufficientMaterial(board) {
    const minors = [];
    let others = 0;
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p) continue;
      const t = p.toLowerCase();
      if (t === 'k') continue;
      if (t === 'b' || t === 'n') minors.push({ t, white: isWhitePiece(p), sq: i });
      else others++;
    }
    if (others > 0) return false;
    if (minors.length <= 1) return true;
    if (minors.length === 2 && minors[0].t === 'b' && minors[1].t === 'b' && minors[0].white !== minors[1].white) {
      const c0 = ((minors[0].sq >> 3) + (minors[0].sq & 7)) & 1;
      const c1 = ((minors[1].sq >> 3) + (minors[1].sq & 7)) & 1;
      return c0 === c1;
    }
    return false;
  }

  function outcomeFor(st, keys) {
    const legal = legalMoves(st, st.turn);
    const check = inCheck(st, st.turn);
    const mk = (over, type, winner) => ({ over, type, winner, check, moves: legal });
    if (!legal.length) return check ? mk(true, 'checkmate', otherColor(st.turn)) : mk(true, 'stalemate', null);
    if (st.halfmove >= 100) return mk(true, 'fifty', null);
    if (insufficientMaterial(st.board)) return mk(true, 'insufficient', null);
    if (keys && keys.length >= 5) {
      const key = positionKey(st);
      let count = 0;
      for (let i = keys.length - 1; i >= 0; i--) if (keys[i] === key) count++;
      // the current position is already in keys, so it needs two earlier occurrences
      if (count >= 3) return mk(true, 'threefold', null);
    }
    return mk(false, 'ongoing', null);
  }

  /* ── Evaluation: material + piece-square tables ─────────────────── */
  /* Tables are written from White's side with the first row = rank 8,
     which matches the engine's board indexing. */
  const PST = {
    p: [
        0,  0,  0,  0,  0,  0,  0,  0,
       50, 50, 50, 50, 50, 50, 50, 50,
       10, 10, 20, 30, 30, 20, 10, 10,
        5,  5, 10, 25, 25, 10,  5,  5,
        0,  0,  0, 20, 20,  0,  0,  0,
        5, -5,-10,  0,  0,-10, -5,  5,
        5, 10, 10,-20,-20, 10, 10,  5,
        0,  0,  0,  0,  0,  0,  0,  0
    ],
    n: [
      -50,-40,-30,-30,-30,-30,-40,-50,
      -40,-20,  0,  0,  0,  0,-20,-40,
      -30,  0, 10, 15, 15, 10,  0,-30,
      -30,  5, 15, 20, 20, 15,  5,-30,
      -30,  0, 15, 20, 20, 15,  0,-30,
      -30,  5, 10, 15, 15, 10,  5,-30,
      -40,-20,  0,  5,  5,  0,-20,-40,
      -50,-40,-30,-30,-30,-30,-40,-50
    ],
    b: [
      -20,-10,-10,-10,-10,-10,-10,-20,
      -10,  0,  0,  0,  0,  0,  0,-10,
      -10,  0,  5, 10, 10,  5,  0,-10,
      -10,  5,  5, 10, 10,  5,  5,-10,
      -10,  0, 10, 10, 10, 10,  0,-10,
      -10, 10, 10, 10, 10, 10, 10,-10,
      -10,  5,  0,  0,  0,  0,  5,-10,
      -20,-10,-10,-10,-10,-10,-10,-20
    ],
    r: [
        0,  0,  0,  0,  0,  0,  0,  0,
        5, 10, 10, 10, 10, 10, 10,  5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
        0,  0,  0,  5,  5,  0,  0,  0
    ],
    q: [
      -20,-10,-10, -5, -5,-10,-10,-20,
      -10,  0,  0,  0,  0,  0,  0,-10,
      -10,  0,  5,  5,  5,  5,  0,-10,
       -5,  0,  5,  5,  5,  5,  0, -5,
        0,  0,  5,  5,  5,  5,  0, -5,
      -10,  5,  5,  5,  5,  5,  0,-10,
      -10,  0,  5,  0,  0,  0,  0,-10,
      -20,-10,-10, -5, -5,-10,-10,-20
    ],
    k: [
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -20,-30,-30,-40,-40,-30,-30,-20,
      -10,-20,-20,-20,-20,-20,-20,-10,
       20, 20,  0,  0,  0,  0, 20, 20,
       20, 30, 10,  0,  0, 10, 30, 20
    ],
    kEnd: [
      -50,-40,-30,-20,-20,-30,-40,-50,
      -30,-20,-10,  0,  0,-10,-20,-30,
      -30,-10, 20, 30, 30, 20,-10,-30,
      -30,-10, 30, 40, 40, 30,-10,-30,
      -30,-10, 30, 40, 40, 30,-10,-30,
      -30,-10, 20, 30, 30, 20,-10,-30,
      -30,-30,  0,  0,  0,  0,-30,-30,
      -50,-30,-30,-30,-30,-30,-30,-50
    ]
  };

  /* Positive = good for White, centipawns. Runs at every leaf, so the
     tables are typed arrays indexed by character code and nothing is
     allocated per call. */
  const wPawnFiles = new Int8Array(8);
  const bPawnFiles = new Int8Array(8);
  const PC_TYPE = new Int8Array(128);     // 1 pawn … 6 king
  const PC_SIGN = new Int8Array(128);     // +1 white, -1 black
  const PC_VALUE = new Int16Array(128);
  const PC_PHASE = new Int16Array(128);
  const PST_TYPED = { 1: new Int16Array(PST.p), 2: new Int16Array(PST.n), 3: new Int16Array(PST.b), 4: new Int16Array(PST.r), 5: new Int16Array(PST.q) };
  const KING_PST = new Int16Array(PST.k);
  const KING_END_PST = new Int16Array(PST.kEnd);

  (function initPieceChars() {
    const map = { p: 1, n: 2, b: 3, r: 4, q: 5, k: 6 };
    const value = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
    const phase = { n: 320, b: 330, r: 500, q: 900 };
    const chars = 'pnbrqkPNBRQK';
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const code = ch.charCodeAt(0);
      const lower = ch.toLowerCase();
      PC_TYPE[code] = map[lower];
      PC_SIGN[code] = ch === lower ? -1 : 1;
      PC_VALUE[code] = value[lower];
      PC_PHASE[code] = phase[lower] || 0;
    }
  })();

  function evaluate(st) {
    const b = st.board;
    let score = 0, phaseMaterial = 0, wBishops = 0, bBishops = 0, wKing = -1, bKing = -1;
    wPawnFiles.fill(0);
    bPawnFiles.fill(0);
    for (let i = 0; i < 64; i++) {
      const ch = b[i];
      if (ch === null) continue;
      const code = ch.charCodeAt(0);
      const t = PC_TYPE[code];
      const white = PC_SIGN[code] > 0;
      if (t === 1) { if (white) wPawnFiles[i & 7]++; else bPawnFiles[i & 7]++; }
      else if (t === 6) { if (white) wKing = i; else bKing = i; continue; }
      else {
        phaseMaterial += PC_PHASE[code];
        if (t === 3) { if (white) wBishops++; else bBishops++; }
      }
      const sq = white ? i : (i ^ 56);
      const v = PC_VALUE[code] + PST_TYPED[t][sq];
      score += white ? v : -v;
    }
    const phase = phaseMaterial >= 6400 ? 1 : phaseMaterial / 6400;
    if (wKing >= 0) score += KING_PST[wKing] * phase + KING_END_PST[wKing] * (1 - phase);
    if (bKing >= 0) score -= KING_PST[bKing ^ 56] * phase + KING_END_PST[bKing ^ 56] * (1 - phase);
    if (wBishops >= 2) score += 28;
    if (bBishops >= 2) score -= 28;
    for (let f = 0; f < 8; f++) {
      const wf = wPawnFiles[f], bf = bPawnFiles[f];
      if (wf) {
        if (wf > 1) score -= 14 * (wf - 1);
        if (!((f > 0 ? wPawnFiles[f - 1] : 0) + (f < 7 ? wPawnFiles[f + 1] : 0))) score -= 15 * wf;
      }
      if (bf) {
        if (bf > 1) score += 14 * (bf - 1);
        if (!((f > 0 ? bPawnFiles[f - 1] : 0) + (f < 7 ? bPawnFiles[f + 1] : 0))) score += 15 * bf;
      }
    }
    // side-to-move tempo
    score += st.turn === 'w' ? 8 : -8;
    return score;
  }

  function materialBalance(st) {
    let total = 0;
    for (let i = 0; i < 64; i++) {
      const p = st.board[i];
      if (!p) continue;
      const t = p.toLowerCase();
      if (t !== 'k') total += isWhitePiece(p) ? PIECE_VALUES[t] : -PIECE_VALUES[t];
    }
    return total;
  }

  /* ── Search ───────────────────────────────────────────────────── */
  function eloConfig(elo) {
    const e = clamp(Math.round(Number(elo) || 1400), 600, 2400);
    const depth = e < 1000 ? 1 : e < 1600 ? 2 : e < 2200 ? 3 : 4;
    const timeMs = e < 1000 ? 180 : e < 1600 ? 380 : e < 2200 ? 700 : 1100;
    const noise = Math.max(0, 1800 - e) * 0.13;
    const blunder = Math.max(0, 1350 - e) / 2400;
    return { elo: e, depth, timeMs, noise, blunder };
  }

  function eloTitle(elo) {
    const e = Number(elo) || 1400;
    if (e < 800) return 'Wandering Pawn';
    if (e < 1100) return 'Fog Apprentice';
    if (e < 1400) return 'Cloister Knight';
    if (e < 1700) return 'Sefirah Adept';
    if (e < 2000) return 'Tower Engine';
    if (e < 2300) return 'Abyss Warden';
    return 'The Unblinking';
  }

  function moveOrderValue(m) {
    let s = 0;
    if (m.captured) s += 10000 + PIECE_VALUES[m.captured.toLowerCase()] * 16 - PIECE_VALUES[m.t] * 4;
    if (m.promo) s += 8000 + PIECE_VALUES[m.promo] * 20;
    if (m.castle) s += 300;
    return s;
  }

  /* Iterative-deepening search exposed as a stepper so the browser can
     yield between root moves while Node can run it synchronously. */
  function createSearch(st, options) {
    options = options || {};
    const elo = options.elo != null ? eloConfig(options.elo) : null;
    const maxDepth = clamp(options.maxDepth != null ? options.maxDepth : (elo ? elo.depth : 3), 1, 24);
    const timeMs = Math.max(20, options.timeMs != null ? options.timeMs : (elo ? elo.timeMs : 500));
    const noise = options.noise != null ? options.noise : (elo ? elo.noise : 0);
    const startTime = Date.now();
    const deadline = startTime + timeMs;

    let nodes = 0;
    let timedOut = false;
    const pvTable = new Array(maxDepth + 16).fill(null);

    const isNoisy = m => !!(m.captured || m.promo);

    function quiesce(ply, alpha, beta, quickDepth) {
      if (timedOut) return 0;
      if ((nodes & 127) === 0 && Date.now() > deadline) { timedOut = true; return 0; }
      nodes++;
      if (st.halfmove >= 100) return 0;
      const check = inCheck(st, st.turn);
      let best;
      if (check) {
        best = -INF;
        if (quickDepth > 6) return 0;
      } else {
        // stand-pat, always from the side to move's point of view
        const white = evaluate(st);
        best = st.turn === 'w' ? white : -white;
        if (best >= beta) return best;
        if (best > alpha) alpha = best;
        if (quickDepth > 4) return best;
      }
      const candidates = check ? legalMoves(st, st.turn) : legalMoves(st, st.turn, isNoisy);
      if (!candidates.length) {
        return check ? -(MATE_SCORE - ply) : best;
      }
      candidates.sort((a, b) => moveOrderValue(b) - moveOrderValue(a));
      for (let i = 0; i < candidates.length; i++) {
        const m = candidates[i];
        // delta pruning: even winning this capture cannot reach alpha
        if (!check && !m.promo && m.captured && best + PIECE_VALUES[m.captured.toLowerCase()] + 140 < alpha) continue;
        const undo = applyMove(st, m);
        const sc = -quiesce(ply + 1, -beta, -alpha, quickDepth + 1);
        undoMove(st, m, undo);
        if (timedOut) return 0;
        if (sc > best) best = sc;
        if (best > alpha) alpha = best;
        if (alpha >= beta) break;
      }
      return best;
    }

    function negamax(depth, alpha, beta, ply) {
      pvTable[ply] = null;
      if (timedOut) return 0;
      if ((nodes & 127) === 0 && Date.now() > deadline) { timedOut = true; return 0; }
      nodes++;
      if (st.halfmove >= 100) return 0;
      if (depth <= 0) {
        return quiesce(ply, alpha, beta, 0);
      }
      const check = inCheck(st, st.turn);
      const moves = legalMoves(st, st.turn);
      if (!moves.length) {
        return check ? -(MATE_SCORE - ply) : 0;
      }
      moves.sort((a, b) => moveOrderValue(b) - moveOrderValue(a));
      let best = -INF;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const undo = applyMove(st, m);
        const sc = -negamax(depth - 1, -beta, -alpha, ply + 1);
        undoMove(st, m, undo);
        if (timedOut) return 0;
        if (sc > best) {
          best = sc;
          const child = pvTable[ply + 1];
          pvTable[ply] = child ? [m].concat(child) : [m];
        }
        if (sc > alpha) alpha = sc;
        if (alpha >= beta) break;
      }
      return best;
    }

    let rootMoves = legalMoves(st, st.turn);
    rootMoves.sort((a, b) => moveOrderValue(b) - moveOrderValue(a));

    let bestMove = rootMoves.length ? rootMoves[0] : null;
    let bestRaw = 0;
    let bestLine = bestMove ? [bestMove] : [];
    let completedDepth = 0;
    let finished = !rootMoves.length;
    let depth = 0, idx = 0, alpha = -INF;
    let iterBest = null, iterScore = -INF, iterRaw = -INF, iterLine = null;

    function beginIteration() {
      depth++;
      idx = 0;
      alpha = -INF;
      iterBest = null;
      iterScore = -INF;
      iterRaw = -INF;
      iterLine = null;
      if (bestMove) {
        const i = rootMoves.indexOf(bestMove);
        if (i > 0) {
          rootMoves.splice(i, 1);
          rootMoves.unshift(bestMove);
        }
      }
    }

    function step() {
      if (finished) return true;
      if (depth === 0) beginIteration();
      if (idx >= rootMoves.length) {
        if (iterBest) {
          bestMove = iterBest;
          bestRaw = iterRaw;
          bestLine = iterLine || [iterBest];
          completedDepth = depth;
        }
        const elapsed = Date.now() - startTime;
        if (depth >= maxDepth || timedOut) {
          finished = true;
          return true;
        }
        // Predict the next iteration from the average time per depth; stop when it cannot fit.
        const remaining = timeMs - elapsed;
        if (remaining < 25 || (elapsed / depth) * 1.6 > remaining) {
          finished = true;
          return true;
        }
        beginIteration();
      }

      const m = rootMoves[idx++];
      const undo = applyMove(st, m);
      pvTable[1] = null;
      const score = noise > 0
        ? -negamax(depth - 1, -INF, INF, 1)
        : -negamax(depth - 1, -INF, -alpha, 1);
      undoMove(st, m, undo);
      if (timedOut) {
        // Keep the partial first iteration if nothing has been committed yet.
        if (iterBest && completedDepth === 0) {
          bestMove = iterBest;
          bestRaw = iterRaw;
          bestLine = iterLine || [iterBest];
        }
        finished = true;
        return true;
      }
      const noisy = score + (noise ? (Math.random() - 0.5) * noise : 0);
      if (iterBest === null || noisy > iterScore) {
        iterBest = m;
        iterScore = noisy;
        iterRaw = score;
        const child = pvTable[1];
        iterLine = child ? [m].concat(child) : [m];
      }
      if (score > alpha) alpha = score;
      return false;
    }

    return {
      get done() { return finished; },
      step,
      result() {
        return {
          move: bestMove,
          score: bestRaw,
          depth: completedDepth,
          nodes,
          pv: bestLine
        };
      }
    };
  }

  function searchPosition(st, options) {
    const search = createSearch(st, options);
    let guard = 0;
    while (!search.done && guard++ < 4096) search.step();
    return search.result();
  }

  function scoreToMate(score) {
    if (score > MATE_THRESHOLD) return Math.ceil((MATE_SCORE - score) / 2);
    if (score < -MATE_THRESHOLD) return -Math.ceil((MATE_SCORE + score) / 2);
    return 0;
  }

  /* Convert an engine result (side-to-move POV) into a UI analysis block
     with White-relative numbers. */
  function toAnalysis(st, result, elapsedMs) {
    const mate = scoreToMate(result.score);
    const whiteScore = st.turn === 'w' ? result.score : -result.score;
    const whiteMate = mate === 0 ? 0 : (st.turn === 'w' ? mate : -mate);
    const pvUci = [], pvSan = [], work = cloneState(st);
    for (let i = 0; i < result.pv.length && i < 8; i++) {
      const m = result.pv[i];
      const legal = legalMoves(work, work.turn);
      const match = legal.find(o => o.from === m.from && o.to === m.to && (o.promo || '') === (m.promo || ''));
      if (!match) break;
      pvUci.push(moveToUci(match));
      pvSan.push(toSan(work, match, legal));
      applyMove(work, match);
    }
    return {
      key: positionKey(st), turn: st.turn,
      cp: mate === 0 ? whiteScore : null, mate: whiteMate, scoreSide: result.score,
      depth: result.depth, nodes: result.nodes, timeMs: elapsedMs || 0,
      bestUci: result.move ? moveToUci(result.move) : null, pvUci, pvSan
    };
  }

  function analyzePosition(st, options) {
    const started = Date.now();
    const result = searchPosition(st, options);
    return toAnalysis(st, result, Date.now() - started);
  }

  /* ── PGN ──────────────────────────────────────────────────────── */
  function pgnHeadersToObject(text) {
    const headers = {};
    const re = /\[(\w+)\s+"([^"]*)"\]/g;
    let m;
    while ((m = re.exec(text))) headers[m[1]] = m[2];
    return headers;
  }

  function parsePgn(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Nothing to import');
    const headers = pgnHeadersToObject(text);
    let body = text.replace(/\[[^\]]*\]/g, ' ');
    let prev;
    do {
      prev = body;
      // strip comments, annotations and recursive variations
      body = body.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ').replace(/\([^()]*\)/g, ' ').replace(/\$\d+/g, ' ');
    } while (body !== prev);
    const tokens = body.split(/\s+/).map(t => t.trim()).filter(Boolean);
    const moves = [];
    let result = '*';
    for (let i = 0; i < tokens.length; i++) {
      let tok = tokens[i];
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) { result = tok; break; }
      tok = tok.replace(/^\d+\.+/, '');
      if (tok && !/^\d+$/.test(tok)) moves.push(tok);
    }
    const startFen = headers.FEN || START_FEN;
    parseFen(startFen); // throws when invalid
    return { headers, moves, result, startFen };
  }

  function buildPgn(meta, startFen, entries, result) {
    const lines = [];
    const header = (k, v) => lines.push('[' + k + ' "' + v + '"]');
    header('Event', meta.event || 'Fog Board Casual');
    header('Site', meta.site || 'Atlas — The Fog Board');
    header('Date', meta.date || new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
    header('Round', meta.round || '-');
    header('White', meta.white || 'White');
    header('Black', meta.black || 'Black');
    header('Result', result);
    if (meta.mode) header('Mode', meta.mode);
    if (startFen && startFen !== START_FEN) { header('SetUp', '1'); header('FEN', startFen); }
    const start = parseFen(startFen || START_FEN);
    let number = start.fullmove, moveText = '', needsNumber = true, plyIsWhite = start.turn === 'w';
    for (let i = 0; i < entries.length; i++) {
      if (plyIsWhite) { moveText += number + '. '; needsNumber = false; }
      else if (needsNumber) { moveText += number + '... '; needsNumber = false; }
      moveText += entries[i].san + ' ';
      if (plyIsWhite) { number++; plyIsWhite = false; } else { plyIsWhite = true; needsNumber = true; }
    }
    moveText += result;
    lines.push('');
    // wrap move text at 80 characters
    let line = '';
    for (const word of moveText.trim().split(' ')) {
      if ((line + word).length > 78) { lines.push(line.trimEnd()); line = ''; }
      line += word + ' ';
    }
    if (line.trim()) lines.push(line.trimEnd());
    return lines.join('\n') + '\n';
  }

  function resultTag(outcome) {
    if (!outcome || !outcome.over) return '*';
    if (outcome.winner === 'w') return '1-0';
    if (outcome.winner === 'b') return '0-1';
    return '1/2-1/2';
  }

  /* ── Exports (Node: engine for the self-test) ─────────────────── */
  const ENGINE = {
    START_FEN, FILES, MATE_SCORE, PIECE_VALUES, PIECE_NAMES, PIECE_GLYPHS, PROMO_CHOICES,
    PUZZLES, eloConfig, eloTitle,
    squareName, squareIndex, otherColor,
    newChessState, cloneState, parseFen, toFen, positionKey, epKey, copyUndo, resetUndoPool,
    findKing, isAttacked, inCheck,
    generatePseudoMoves, legalMoves, applyMove, undoMove,
    moveToUci, moveFromUci, toSan, parseSan,
    perft, insufficientMaterial, outcomeFor,
    evaluate, materialBalance,
    createSearch, searchPosition, scoreToMate, toAnalysis, analyzePosition,
    parsePgn, buildPgn, resultTag
  };

  if (IS_NODE) {
    module.exports = ENGINE;
    return;
  }

  /* ══════════════════════════════════════════════════════════════
     PART II · INTERFACE
     ══════════════════════════════════════════════════════════════ */
  if (typeof document === 'undefined') return;

  const $id = id => document.getElementById(id);
  const reducedMotion = (window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false });
  const PREFS_KEY = 'atlas-chess-v1';
  const STATS_KEY = 'atlas-chess-stats-v1';
  const THEME_KEY = 'atlas-theme-v1';

  const CLOCK_PRESETS = {
    unlimited: { base: 0, inc: 0, label: 'No clock' },
    '5+0': { base: 300000, inc: 0, label: '5 min' },
    '10+0': { base: 600000, inc: 0, label: '10 min' },
    '3+2': { base: 180000, inc: 2000, label: '3 min + 2 s' }
  };

  const BOARD_THEMES = {
    bone: {
      label: 'Bone & Ink', light: '#e9e6da', dark: '#26262b', frame: '#0d0d0f',
      whiteFill: ['#ffffff', '#d6d1c0'], whiteEdge: '#13130f',
      blackFill: ['#2e2e31', '#050506'], blackEdge: '#f3f0e4',
      markOnLight: '#13130f', markOnDark: '#f4f1e4',
      lastMove: 'rgba(163, 122, 44, .34)', selected: 'rgba(163, 122, 44, .58)', danger: 'rgba(168, 67, 47, .72)',
      hoverOnLight: 'rgba(0, 0, 0, .07)', hoverOnDark: 'rgba(255, 255, 255, .10)',
      hint: 'rgba(31, 107, 58, .85)', wrong: 'rgba(168, 67, 47, .8)'
    },
    ashen: {
      label: 'Ashen', light: '#cfcfcf', dark: '#6b6b6b', frame: '#151515',
      whiteFill: ['#ffffff', '#dcdcdc'], whiteEdge: '#0d0d0d',
      blackFill: ['#2a2a2a', '#060606'], blackEdge: '#f4f4f4',
      markOnLight: '#0d0d0d', markOnDark: '#fafafa',
      lastMove: 'rgba(40, 40, 40, .26)', selected: 'rgba(40, 40, 40, .4)', danger: 'rgba(160, 50, 36, .7)',
      hoverOnLight: 'rgba(0, 0, 0, .07)', hoverOnDark: 'rgba(255, 255, 255, .10)',
      hint: 'rgba(24, 90, 52, .85)', wrong: 'rgba(160, 50, 36, .8)'
    },
    abyss: {
      label: 'Abyss', light: '#3a3e44', dark: '#0c0e11', frame: '#040506',
      whiteFill: ['#fbfbf8', '#cfcbbd'], whiteEdge: '#08090a',
      blackFill: ['#33363b', '#0a0b0d'], blackEdge: '#ecebe4',
      markOnLight: '#f2efe2', markOnDark: '#f2efe2',
      lastMove: 'rgba(200, 190, 150, .22)', selected: 'rgba(200, 190, 150, .45)', danger: 'rgba(224, 117, 95, .7)',
      hoverOnLight: 'rgba(255, 255, 255, .07)', hoverOnDark: 'rgba(255, 255, 255, .09)',
      hint: 'rgba(140, 220, 170, .85)', wrong: 'rgba(224, 117, 95, .8)'
    }
  };

  const TAROT = {
    win: { num: 'XIX', name: 'The Sun', line: 'The fog parts. The sequence holds.' },
    loss: { num: 'XVI', name: 'The Tower', line: 'The board collapses. Build it again.' },
    draw: { num: 'XII', name: 'The Hanged Man', line: 'Suspended between two worlds.' },
    puzzle: { num: 'XVII', name: 'The Star', line: 'A thread of light in the Sequence.' }
  };

  /* ── Sound: WebAudio blips, off by default, made on a gesture ─── */
  const Sound = {
    enabled: false,
    ctx: null,
    ensure() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return;
      }
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      } catch (_) { this.ctx = null; }
    },
    blip(freq, dur, type, gain, delay) {
      if (!this.enabled) return;
      this.ensure();
      const ac = this.ctx;
      if (!ac) return;
      try {
        const t0 = ac.currentTime + (delay || 0);
        const osc = ac.createOscillator();
        const g = ac.createGain();
        osc.type = type || 'square';
        osc.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(gain || 0.04, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(ac.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      } catch (_) {}
    },
    move() { this.blip(392, 0.055, 'square', 0.035); },
    capture() { this.blip(196, 0.075, 'square', 0.05); this.blip(294, 0.05, 'triangle', 0.03, 0.03); },
    check() { this.blip(587, 0.06, 'triangle', 0.045); this.blip(740, 0.08, 'triangle', 0.04, 0.07); },
    wrong() { this.blip(150, 0.1, 'sawtooth', 0.04); },
    end() { this.blip(330, 0.12, 'triangle', 0.05); this.blip(440, 0.16, 'triangle', 0.045, 0.13); }
  };

  /* ── Interface state ──────────────────────────────────────────── */
  const U = {
    mode: 'cpu', state: parseFen(START_FEN), startFen: START_FEN,
    humanColor: 'w', orientation: 'w', elo: 1400, boardTheme: 'bone', view: '2d', tab: 'analysis',
    toggles: { hints: true, coords: true, sound: false, ink: true },
    clockPreset: 'unlimited', clock: { w: 0, b: 0, inc: 0, running: false, paused: false, last: 0 },
    history: [], positionKeys: [], lastMove: null,
    review: null, reviewState: null, selected: null, legal: [], allLegal: [],
    hover: null, cursor: null, drag: null, downWasSelected: false,
    thinking: false, outcome: null, analysis: null, lastQuality: null,
    hintArrow: null, promo: null, promoReturn: null,
    ink: [], inkRunning: false, wrongUntil: 0,
    searchToken: 0, analysisToken: 0, recorded: false, puzzle: null,
    stats: { games: 0, wins: 0, losses: 0, draws: 0, streak: 0, bestStreak: 0, puzzlesSolved: {} },
    toastTimer: 0
  };

  let canvas = null;
  let ctx = null;
  let layout = null;
  let rafId = 0;
  let autoRedrawTimer = 0;

  const pieceColor = p => (isWhitePiece(p) ? 'w' : 'b');
  const sideName = c => (c === 'w' ? 'White' : 'Black');
  const setText = (id, text) => { const el = $id(id); if (el) el.textContent = text; };

  /* ── Theme — same storage key + event contract as app.js ──────── */
  const THEME_COLORS = { light: '#d6d5d2', dark: '#0a1220' };

  function applyTheme(theme, persist) {
    const next = theme === 'dark' ? 'dark' : 'light';
    const dark = next === 'dark';
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    const btn = $id('themeToggle');
    if (btn) {
      btn.setAttribute('aria-label', dark ? 'Switch to the gray-fog paper theme' : 'Switch to the dark cloth theme');
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
      btn.title = dark ? 'Switch to the paper theme' : 'Switch to the dark cloth theme';
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[next]);
    if (persist !== false) { try { localStorage.setItem(THEME_KEY, next); } catch (_) {} }
    try { window.dispatchEvent(new CustomEvent('atlas-theme', { detail: { theme: next } })); } catch (_) {}
    redraw();
  }

  function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (_) {}
    if (saved !== 'dark' && saved !== 'light') saved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    applyTheme(saved, false);

    const btn = $id('themeToggle');
    if (btn) btn.addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true));
    /* keep tabs in sync when the theme is flipped elsewhere */
    window.addEventListener('storage', e => {
      if (e && e.key === THEME_KEY && (e.newValue === 'dark' || e.newValue === 'light')) applyTheme(e.newValue, false);
    });
    /* another module may dispatch 'atlas-theme' directly */
    window.addEventListener('atlas-theme', e => {
      const next = e && e.detail && e.detail.theme;
      if ((next === 'dark' || next === 'light') && document.documentElement.dataset.theme !== next) applyTheme(next, false);
    });
    /* follow the system only while the visitor has not chosen */
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = ev => {
        let stored = null;
        try { stored = localStorage.getItem(THEME_KEY); } catch (_) {}
        if (stored !== 'dark' && stored !== 'light') applyTheme(ev.matches ? 'dark' : 'light', false);
      };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onChange);
    }
  }

  /* ── Preferences + record persistence ─────────────────────────── */
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
      if (!p || typeof p !== 'object') return;
      if (p.elo != null) U.elo = clamp(Math.round(Number(p.elo) || 1400), 600, 2400);
      if (p.view === '2d' || p.view === '3d') U.view = p.view;
      if (p.boardTheme && BOARD_THEMES[p.boardTheme]) U.boardTheme = p.boardTheme;
      if (p.orientation === 'w' || p.orientation === 'b') U.orientation = p.orientation;
      if (p.humanColor === 'w' || p.humanColor === 'b') U.humanColor = p.humanColor;
      if (p.mode === 'cpu' || p.mode === 'local' || p.mode === 'puzzle') U.mode = p.mode;
      if (p.clockPreset && CLOCK_PRESETS[p.clockPreset]) U.clockPreset = p.clockPreset;
      for (const k of ['hints', 'coords', 'sound', 'ink']) if (typeof p[k] === 'boolean') U.toggles[k] = p[k];
      if (p.puzzleIndex != null) U.savedPuzzle = clamp(Number(p.puzzleIndex) || 0, 0, Math.max(0, PUZZLES.length - 1));
    } catch (_) {}
  }

  function savePrefs() {
    try {
      const t = U.toggles;
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        elo: U.elo, view: U.view, boardTheme: U.boardTheme, orientation: U.orientation,
        humanColor: U.humanColor, mode: U.mode, clockPreset: U.clockPreset,
        hints: t.hints, coords: t.coords, sound: t.sound, ink: t.ink,
        puzzleIndex: U.puzzle ? U.puzzle.index : (U.savedPuzzle || 0)
      }));
    } catch (_) {}
  }

  function loadStats() {
    try {
      const raw = JSON.parse(localStorage.getItem(STATS_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return;
      const s = U.stats;
      for (const k of ['games', 'wins', 'losses', 'draws', 'streak', 'bestStreak']) s[k] = Math.max(0, Number(raw[k]) || 0);
      if (raw.puzzlesSolved && typeof raw.puzzlesSolved === 'object') {
        for (const k of Object.keys(raw.puzzlesSolved)) if (raw.puzzlesSolved[k]) s.puzzlesSolved[k] = true;
      }
    } catch (_) {}
  }

  function saveStats() {
    try { localStorage.setItem(STATS_KEY, JSON.stringify(U.stats)); } catch (_) {}
  }

  /* ── Live board state helpers ─────────────────────────────────── */
  function defaultCursor() { return U.orientation === 'w' ? { r: 6, c: 4 } : { r: 1, c: 4 }; }
  function liveKey() { return positionKey(U.state); }
  function viewState() {
    if (U.review == null || U.review >= U.history.length) return U.state;
    if (!U.reviewState) U.reviewState = U.review === 0 ? parseFen(U.startFen) : parseFen(U.history[U.review - 1].fenAfter);
    return U.reviewState;
  }
  function viewLastMove() {
    if (U.review == null || U.review >= U.history.length) return U.lastMove;
    return U.review === 0 ? null : U.history[U.review - 1].move;
  }
  function isReviewing() { return U.review != null && U.review < U.history.length; }
  function isPuzzle() { return U.mode === 'puzzle'; }
  function canInteract() {
    if (U.promo || isReviewing() || U.thinking) return false;
    if (U.outcome && U.outcome.over) return false;
    return !(U.mode === 'cpu' && U.state.turn !== U.humanColor);
  }

  /* ── Canvas layout + renderer ─────────────────────────────────── */
  function computeLayout(w, h) {
    const L = { w, h, orientation: U.orientation, view: U.view };
    if (U.view !== '3d') {
      const size = Math.min(w, h);
      Object.assign(L, { type: 'flat', size, sq: size / 8, bx: (w - size) / 2, by: (h - size) / 2 });
    } else {
      Object.assign(L, { type: 'proj', cx: w / 2, topY: h * 0.205, bottomY: h * 0.985, topW: w * 0.60, bottomW: w * 0.92 });
    }
    L.project = (u, v) => [L.cx + (u - 0.5) * (L.topW + (L.bottomW - L.topW) * v), L.topY + (L.bottomY - L.topY) * v];
    L.oriented = (r, c) => (U.orientation === 'w' ? [r, c] : [7 - r, 7 - c]);
    L.quad = (r, c) => {
      const oc = L.oriented(r, c);
      const u0 = oc[1] / 8, u1 = (oc[1] + 1) / 8, v0 = oc[0] / 8, v1 = (oc[0] + 1) / 8;
      if (L.type === 'flat') {
        const x0 = L.bx + u0 * L.size, x1 = L.bx + u1 * L.size;
        const y0 = L.by + v0 * L.size, y1 = L.by + v1 * L.size;
        return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      }
      return [L.project(u0, v0), L.project(u1, v0), L.project(u1, v1), L.project(u0, v1)];
    };
    L.center = (r, c) => {
      const q = L.quad(r, c);
      return [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4];
    };
    L.cellWidth = (r, c) => {
      if (L.type === 'flat') return L.sq;
      const v = (L.oriented(r, c)[0] + 0.5) / 8;
      return (L.topW + (L.bottomW - L.topW) * v) / 8;
    };
    return L;
  }

  function quadPath(c, q) {
    c.beginPath();
    c.moveTo(q[0][0], q[0][1]); c.lineTo(q[1][0], q[1][1]);
    c.lineTo(q[2][0], q[2][1]); c.lineTo(q[3][0], q[3][1]);
    c.closePath();
  }

  function shrinkQuad(q, factor) {
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
    const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    return q.map(p => [cx + (p[0] - cx) * factor, cy + (p[1] - cy) * factor]);
  }

  function pointInQuad(px, py, q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
      if (Math.abs(cross) < 1e-4) continue;
      const s = cross > 0 ? 1 : -1;
      if (!sign) sign = s;
      else if (sign !== s) return false;
    }
    return true;
  }

  function isDarkSquare(r, c) { return ((r + c) & 1) === 1; }

  function drawPiece(c, piece, cx, cy, size, theme, opts) {
    const white = pieceColor(piece) === 'w';
    const term = opts || {};
    const fill = white ? theme.whiteFill : theme.blackFill;
    const edge = white ? theme.whiteEdge : theme.blackEdge;
    const persp = !!term.persp;
    const scale = term.scale || 1;
    const alpha = term.alpha != null ? term.alpha : 1;
    c.save();
    c.globalAlpha = alpha;
    c.translate(cx, cy - (persp ? size * 0.12 : 0));
    c.scale(scale, scale);
    // ground shadow
    c.save();
    c.globalAlpha = alpha * 0.32;
    c.fillStyle = '#000';
    c.beginPath();
    c.ellipse(size * 0.035, size * 0.40, size * 0.29, size * 0.08, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
    const grad = c.createLinearGradient(0, -size * 0.48, 0, size * 0.48);
    grad.addColorStop(0, fill[0]);
    grad.addColorStop(1, fill[1]);
    c.font = Math.round(size * 0.90) + 'px "DejaVu Sans", "Noto Sans Symbols 2", "Segoe UI Symbol", "Apple Symbols", "Arial Unicode MS", "FreeSerif", Georgia, serif';
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    c.lineWidth = Math.max(1.2, size * 0.034);
    c.strokeStyle = edge; c.fillStyle = grad;
    c.strokeText(PIECE_GLYPHS[piece.toLowerCase()], 0, size * 0.03);
    c.fillText(PIECE_GLYPHS[piece.toLowerCase()], 0, size * 0.03);
    c.restore();
  }

  function drawArrow(c, fromSq, toSq, theme, L) {
    if (fromSq < 0) return;
    const fr = fromSq >> 3, fc = fromSq & 7;
    const a = L.center(fr, fc), cell = L.cellWidth(fr, fc);
    c.save();
    c.strokeStyle = theme.hint; c.fillStyle = theme.hint;
    c.lineWidth = Math.max(3, cell * 0.11);
    c.lineCap = 'round';
    if (toSq < 0) {
      quadPath(c, shrinkQuad(L.quad(fr, fc), 0.78));
      c.setLineDash([cell * 0.16, cell * 0.12]);
      c.stroke();
      c.setLineDash([]);
      c.restore();
      return;
    }
    const tr = toSq >> 3, tc = toSq & 7;
    const b = L.center(tr, tc);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const startX = a[0] + ux * cell * 0.28, startY = a[1] + uy * cell * 0.28;
    const endX = b[0] - ux * cell * 0.22, endY = b[1] - uy * cell * 0.22;
    c.globalAlpha = 0.9;
    c.beginPath(); c.moveTo(startX, startY); c.lineTo(endX, endY); c.stroke();
    const head = cell * 0.3;
    c.beginPath();
    c.moveTo(endX + ux * head * 0.45, endY + uy * head * 0.45);
    c.lineTo(endX - uy * head * 0.55 - ux * head * 0.4, endY + ux * head * 0.55 - uy * head * 0.4);
    c.lineTo(endX + uy * head * 0.55 - ux * head * 0.4, endY - ux * head * 0.55 - uy * head * 0.4);
    c.closePath(); c.fill();
    c.restore();
  }

  function drawBoard() {
    if (!ctx || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const w = rect.width, h = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const theme = BOARD_THEMES[U.boardTheme] || BOARD_THEMES.bone;
    const L = computeLayout(w, h);
    layout = L;
    const persp = L.type === 'proj';
    const st = viewState();

    // board frame (flat plate, or perspective box with skirt and side faces)
    if (!persp) {
      ctx.fillStyle = theme.frame;
      ctx.fillRect(0, 0, w, h);
    } else {
      const bl = L.project(0, 1), br = L.project(1, 1), tl = L.project(0, 0), tr = L.project(1, 0);
      const drop = h * 0.05;
      ctx.fillStyle = 'rgba(0,0,0,.30)';
      ctx.beginPath();
      ctx.moveTo(bl[0] - 8, bl[1] + drop + 10); ctx.lineTo(br[0] + 8, br[1] + drop + 10);
      ctx.lineTo(br[0] + 8, br[1]); ctx.lineTo(bl[0] - 8, bl[1]); ctx.closePath(); ctx.fill();
      const outTopW = L.topW + 26, outBotW = L.bottomW + 26;
      ctx.fillStyle = theme.frame;
      quadPath(ctx, [
        [L.cx - outTopW / 2, L.topY - 8], [L.cx + outTopW / 2, L.topY - 8],
        [L.cx + outBotW / 2, L.bottomY + 3], [L.cx - outBotW / 2, L.bottomY + 3]
      ]);
      ctx.fill();
      const grad = ctx.createLinearGradient(0, bl[1], 0, bl[1] + drop);
      grad.addColorStop(0, '#24242a'); grad.addColorStop(1, '#08080a');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bl[0] - 13, bl[1] + 3); ctx.lineTo(br[0] + 13, br[1] + 3);
      ctx.lineTo(br[0] + 13, br[1] + 3 + drop); ctx.lineTo(bl[0] - 13, bl[1] + 3 + drop);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#17171c';
      ctx.beginPath();
      ctx.moveTo(tl[0] - 13, tl[1] - 8); ctx.lineTo(bl[0] - 13, bl[1] + 3);
      ctx.lineTo(bl[0] - 13, bl[1] + 3 + drop); ctx.lineTo(tl[0] - 13, tl[1] - 8 + drop * 0.5);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(tr[0] + 13, tr[1] - 8); ctx.lineTo(br[0] + 13, br[1] + 3);
      ctx.lineTo(br[0] + 13, br[1] + 3 + drop); ctx.lineTo(tr[0] + 13, tr[1] - 8 + drop * 0.5);
      ctx.closePath(); ctx.fill();
    }

    // squares
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        quadPath(ctx, L.quad(r, c));
        ctx.fillStyle = isDarkSquare(r, c) ? theme.dark : theme.light;
        ctx.fill();
      }
    }

    const overlay = (r, c, fill, insetFactor) => {
      quadPath(ctx, insetFactor ? shrinkQuad(L.quad(r, c), insetFactor) : L.quad(r, c));
      ctx.fillStyle = fill;
      ctx.fill();
    };

    const lastMove = viewLastMove();
    if (lastMove) {
      overlay(lastMove.from >> 3, lastMove.from & 7, theme.lastMove);
      overlay(lastMove.to >> 3, lastMove.to & 7, theme.lastMove);
    }

    // hover (only in flat view to keep perspective clean)
    if (U.hover && !persp && !U.drag && !U.thinking) {
      const sameSel = U.selected && U.selected.r === U.hover.r && U.selected.c === U.hover.c;
      if (!sameSel) overlay(U.hover.r, U.hover.c, isDarkSquare(U.hover.r, U.hover.c) ? theme.hoverOnDark : theme.hoverOnLight);
    }

    // selection ring
    if (U.selected) {
      const selQ = shrinkQuad(L.quad(U.selected.r, U.selected.c), 0.88);
      quadPath(ctx, selQ);
      ctx.lineWidth = Math.max(2.5, L.cellWidth(U.selected.r, U.selected.c) * 0.06);
      ctx.strokeStyle = theme.selected;
      ctx.stroke();
      ctx.fillStyle = theme.selected;
      ctx.globalAlpha = 0.28;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // check glow
    const checkColor = (U.outcome && U.outcome.over)
      ? (U.outcome.type === 'checkmate' && U.outcome.winner ? otherColor(U.outcome.winner) : null)
      : st.turn;
    if (checkColor && inCheck(st, checkColor)) {
      const k = findKing(st.board, checkColor);
      if (k >= 0) {
        const kr = k >> 3, kc = k & 7;
        const q = L.quad(kr, kc), cc = L.center(kr, kc), cell = L.cellWidth(kr, kc);
        const glow = ctx.createRadialGradient(cc[0], cc[1], cell * 0.08, cc[0], cc[1], cell * 0.72);
        glow.addColorStop(0, theme.danger); glow.addColorStop(1, 'rgba(0,0,0,0)');
        quadPath(ctx, q); ctx.fillStyle = glow; ctx.fill();
        quadPath(ctx, shrinkQuad(q, 0.86));
        ctx.lineWidth = Math.max(2, cell * 0.045);
        ctx.setLineDash([cell * 0.12, cell * 0.09]);
        ctx.strokeStyle = theme.danger;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // pieces, back to front so perspective overlaps read correctly
    const dragging = U.drag && U.drag.active ? U.drag : null;
    for (let or = 0; or < 8; or++) {
      for (let oc = 0; oc < 8; oc++) {
        const r = U.orientation === 'w' ? or : 7 - or;
        const c = U.orientation === 'w' ? oc : 7 - oc;
        const idx = r * 8 + c;
        const piece = st.board[idx];
        if (!piece) continue;
        const center = L.center(r, c), cellW = L.cellWidth(r, c);
        const opts = { persp, alpha: dragging && idx === dragging.from ? 0.35 : 1 };
        drawPiece(ctx, piece, center[0], center[1], cellW, theme, opts);
      }
    }

    // coordinates inside the edge squares
    if (U.toggles.coords) {
      ctx.save();
      const fs = Math.max(8, Math.min(13, L.cellWidth(0, 0) * 0.21));
      ctx.font = fs + 'px "Silkscreen", "DejaVu Sans", monospace';
      ctx.globalAlpha = 0.72;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      for (let oc = 0; oc < 8; oc++) {
        const c = U.orientation === 'w' ? oc : 7 - oc;
        const row = U.orientation === 'w' ? 7 : 0;
        const q = L.quad(row, c);
        ctx.fillStyle = isDarkSquare(row, c) ? theme.markOnDark : theme.markOnLight;
        ctx.fillText(FILES[c], (q[3][0] + q[0][0]) / 2, Math.max(q[0][1], q[3][1]) - Math.max(2, fs * 0.2));
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (let or = 0; or < 8; or++) {
        const r = U.orientation === 'w' ? or : 7 - or;
        const c = U.orientation === 'w' ? 0 : 7;
        const q = L.quad(r, c);
        ctx.fillStyle = isDarkSquare(r, c) ? theme.markOnDark : theme.markOnLight;
        ctx.fillText(String(8 - r), Math.min(q[0][0], q[1][0]) + Math.max(3, fs * 0.3), (q[0][1] + q[3][1]) / 2);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // legal move markers
    if (U.toggles.hints && !isReviewing() && U.selected && U.legal.length && !dragging) {
      for (let i = 0; i < U.legal.length; i++) {
        const m = U.legal[i];
        const tr = m.to >> 3, tc = m.to & 7;
        const center = L.center(tr, tc), cell = L.cellWidth(tr, tc);
        const mark = isDarkSquare(tr, tc) ? theme.markOnDark : theme.markOnLight;
        ctx.save();
        ctx.fillStyle = mark;
        ctx.strokeStyle = mark;
        if (m.captured) {
          const rx = cell * (persp ? 0.36 : 0.40), ry = persp ? cell * 0.26 : rx;
          ctx.lineWidth = Math.max(2, cell * 0.055);
          ctx.setLineDash([Math.max(3, cell * 0.10), Math.max(2.5, cell * 0.07)]);
          ctx.beginPath();
          ctx.ellipse(center[0], center[1], rx, ry * 0.9, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          const rad = cell * (persp ? 0.10 : 0.135);
          ctx.globalAlpha = 0.78;
          ctx.beginPath();
          if (persp) ctx.ellipse(center[0], center[1] + cell * 0.03, rad, rad * 0.72, 0, 0, Math.PI * 2);
          else ctx.arc(center[0], center[1], rad, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    if (U.hintArrow && Date.now() < U.hintArrow.until) drawArrow(ctx, U.hintArrow.from, U.hintArrow.to, theme, L);

    // keyboard cursor — only while the board is driven from the keyboard
    if (document.activeElement === canvas && canvas.dataset.focusBy !== 'pointer' && U.cursor && !isReviewing()) {
      quadPath(ctx, shrinkQuad(L.quad(U.cursor.r, U.cursor.c), 0.80));
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = isDarkSquare(U.cursor.r, U.cursor.c) ? theme.markOnDark : theme.markOnLight;
      ctx.stroke();
      ctx.restore();
    }

    // dragged piece follows the pointer
    if (dragging) {
      const piece = st.board[dragging.from];
      if (piece) {
        const r = dragging.from >> 3, c = dragging.from & 7;
        drawPiece(ctx, piece, dragging.x, dragging.y, L.cellWidth(r, c), theme, { persp, scale: 1.08 });
      }
    }

    // ink particles
    if (U.ink.length) {
      ctx.save();
      ctx.fillStyle = '#0b0b0d';
      for (let i = 0; i < U.ink.length; i++) {
        const p = U.ink[i];
        ctx.globalAlpha = Math.max(0, p.life) * 0.62;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.5, p.r * p.life), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // wrong-move flash frame
    if (U.wrongUntil && Date.now() < U.wrongUntil) {
      ctx.save();
      ctx.strokeStyle = theme.wrong;
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, w - 6, h - 6);
      ctx.restore();
    }
  }

  function redraw() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      drawBoard();
    });
  }

  function locateSquare(clientX, clientY) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
    const L = layout || computeLayout(rect.width, rect.height);
    if (L.type === 'flat') {
      const oc = Math.floor((x - L.bx) / L.sq), or = Math.floor((y - L.by) / L.sq);
      if (oc < 0 || oc > 7 || or < 0 || or > 7) return null;
      return U.orientation === 'w' ? { r: or, c: oc } : { r: 7 - or, c: 7 - oc };
    }
    for (let or = 0; or < 8; or++) {
      for (let oc = 0; oc < 8; oc++) {
        const r = U.orientation === 'w' ? or : 7 - or;
        const c = U.orientation === 'w' ? oc : 7 - oc;
        if (pointInQuad(x, y, L.quad(r, c))) return { r, c };
      }
    }
    return null;
  }

  function relPos(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function squareClientPoint(name) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const L = computeLayout(rect.width, rect.height);
    const idx = squareIndex(name);
    const center = L.center(idx >> 3, idx & 7);
    return { x: rect.left + center[0], y: rect.top + center[1] };
  }

  /* ── Ink particles ────────────────────────────────────────────── */
  function spawnInk(idx) {
    if (!U.toggles.ink || reducedMotion.matches || !layout) return;
    const r = idx >> 3, c = idx & 7;
    const center = layout.center(r, c);
    const cell = layout.cellWidth(r, c);
    for (let i = 0; i < 11; i++) {
      U.ink.push({
        x: center[0] + (Math.random() - 0.5) * cell * 0.4,
        y: center[1] + (Math.random() - 0.5) * cell * 0.4,
        vx: (Math.random() - 0.5) * cell * 0.045,
        vy: -Math.random() * cell * 0.04 - cell * 0.006,
        r: cell * (0.03 + Math.random() * 0.05),
        life: 1
      });
    }
    if (!U.inkRunning) {
      U.inkRunning = true;
      requestAnimationFrame(tickInk);
    }
  }

  function tickInk() {
    U.inkRunning = false;
    const cell = layout ? layout.cellWidth(0, 0) : 40;
    for (let i = 0; i < U.ink.length; i++) {
      const p = U.ink[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += cell * 0.0016;
      p.life -= 0.04;
    }
    U.ink = U.ink.filter(p => p.life > 0);
    drawBoard();
    if (U.ink.length) {
      U.inkRunning = true;
      requestAnimationFrame(tickInk);
    }
  }

  /* ── Clocks ───────────────────────────────────────────────────── */
  function formatClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function clockName(color) {
    const side = sideName(color);
    if (U.mode === 'cpu') return color === U.humanColor ? 'You · ' + side : 'Engine · ' + side;
    return side;
  }

  function clockActive() {
    return U.mode !== 'puzzle' && U.clockPreset !== 'unlimited';
  }

  function renderClocks() {
    const bar = $id('clockbar');
    if (!bar) return;
    const on = clockActive();
    bar.hidden = !on;
    if (!on) return;
    const topColor = U.orientation === 'w' ? 'b' : 'w';
    const bottomColor = U.orientation === 'w' ? 'w' : 'b';
    const paint = (which, color) => {
      const wrap = $id('clock-' + which);
      const nameEl = $id('clock-' + which + '-name');
      const timeEl = $id('clock-' + which + '-time');
      if (nameEl) nameEl.textContent = clockName(color);
      if (timeEl) timeEl.textContent = formatClock(U.clock[color]);
      if (wrap) {
        const finished = U.outcome && U.outcome.over;
        wrap.classList.toggle('is-active', !finished && U.clock.running && !U.clock.paused && U.state.turn === color);
        wrap.classList.toggle('is-low', U.clock[color] <= 20000 && U.clock[color] > 0);
      }
    };
    paint('top', topColor);
    paint('bottom', bottomColor);
  }

  function resetClocks() {
    const preset = CLOCK_PRESETS[U.clockPreset] || CLOCK_PRESETS.unlimited;
    U.clock.w = preset.base;
    U.clock.b = preset.base;
    U.clock.inc = preset.inc;
    U.clock.running = false;
    U.clock.paused = false;
    U.clock.last = performance.now();
    const pauseBtn = $id('clock-pause');
    if (pauseBtn) {
      pauseBtn.setAttribute('aria-pressed', 'false');
      pauseBtn.textContent = 'Pause';
    }
    renderClocks();
  }

  function clockFlush() {
    const now = performance.now();
    const elapsed = Math.max(0, now - (U.clock.last || now));
    U.clock.last = now;
    if (!clockActive() || !U.clock.running || U.clock.paused) return;
    if (U.outcome && U.outcome.over) return;
    const side = U.state.turn;
    U.clock[side] = Math.max(0, U.clock[side] - elapsed);
    if (U.clock[side] <= 0) {
      U.outcome = { over: true, type: 'timeout', winner: otherColor(side), check: false, moves: [] };
      handleGameOver();
      updateAll();
    }
  }

  function toggleClockPause() {
    if (!clockActive()) {
      announce('No clock is running — pick 5+0, 10+0 or 3+2 first.');
      return;
    }
    clockFlush();
    U.clock.paused = !U.clock.paused;
    U.clock.last = performance.now();
    const pauseBtn = $id('clock-pause');
    if (pauseBtn) {
      pauseBtn.setAttribute('aria-pressed', String(U.clock.paused));
      pauseBtn.textContent = U.clock.paused ? 'Resume' : 'Pause';
    }
    renderClocks();
    announce(U.clock.paused ? 'Clock paused.' : 'Clock resumed.');
  }

  /* ── Status + announcements ───────────────────────────────────── */
  function outcomeText(out) {
    if (!out || !out.over) return '';
    const cpu = U.mode === 'cpu';
    const winName = out.winner ? (cpu ? (out.winner === U.humanColor ? 'you' : 'the engine') : sideName(out.winner)) : '';
    switch (out.type) {
      case 'checkmate': return 'Checkmate — ' + winName + ' win' + (winName === 'you' ? '' : 's') + '.';
      case 'stalemate': return 'Stalemate — the fog holds the draw.';
      case 'threefold': return 'Draw by threefold repetition.';
      case 'fifty': return 'Draw by the fifty-move rule.';
      case 'insufficient': return 'Draw by insufficient material.';
      case 'timeout': return 'Time out — ' + winName + ' win' + (winName === 'you' ? '' : 's') + ' on the clock.';
      case 'resign': return 'Resignation — ' + winName + ' win' + (winName === 'you' ? '' : 's') + '.';
      case 'agreement': return 'Draw by agreement.';
      default: return 'The game is over.';
    }
  }

  function statusText() {
    const st = U.state;
    const check = inCheck(st, st.turn) && !(U.outcome && U.outcome.over);
    if (isReviewing()) {
      return 'Reviewing move ' + U.review + ' of ' + U.history.length + ' — press End to return to the live position.';
    }
    if (isPuzzle()) {
      const p = PUZZLES[U.puzzle ? U.puzzle.index : 0];
      if (U.outcome && U.outcome.over) return outcomeText(U.outcome) + (U.outcome.type === 'stalemate' ? ' Trial drawn — well found.' : '');
      if (U.puzzle && U.puzzle.solved) return 'Trial complete — ' + p.verdict + '. Press Next for another trial.';
      if (U.thinking) return 'The trial replies…';
      return sideName(st.turn) + ' to move — ' + p.title + ' (' + p.theme + ')';
    }
    if (U.outcome && U.outcome.over) return outcomeText(U.outcome);
    if (U.mode === 'cpu') {
      if (U.thinking) return check ? 'Check! The engine is thinking…' : 'The engine is thinking…';
      if (st.turn === U.humanColor) {
        if (check) return 'Check — your move.';
        return U.history.length ? 'Your move.' : 'Your move — pick a ' + (U.humanColor === 'w' ? 'white' : 'black') + ' piece.';
      }
      return 'Engine to move.';
    }
    // local two-player
    if (check) return 'Check — ' + sideName(st.turn) + ' to move.';
    return sideName(st.turn) + ' to move' + (U.history.length ? '.' : ' — local two-player game.');
  }

  function updateStatus() {
    const el = $id('status-live');
    if (!el) return;
    const text = statusText();
    if (el.textContent !== text) el.textContent = text;
    const view = viewState();
    const check = !(U.outcome && U.outcome.over) && inCheck(view, view.turn);
    el.classList.toggle('is-check', check && !isReviewing());
    el.classList.toggle('is-thinking', !!U.thinking);
    const wrap = $id('board-wrap');
    if (wrap) wrap.classList.toggle('is-thinking', !!U.thinking);
    const banner = $id('review-banner');
    if (banner) banner.hidden = !isReviewing();
    if (canvas) {
      const label = isReviewing()
        ? 'Chess board, reviewing move ' + U.review + ' of ' + U.history.length
        : 'Chess board — ' + sideName(view.turn) + ' to move' + (check ? ', in check' : '') + (U.outcome && U.outcome.over ? ', game over' : '');
      canvas.setAttribute('aria-label', label);
    }
  }

  function announce(text) { setText('status-live', text); }

  function pushToast(text) {
    const el = $id('capture-toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(U.toastTimer);
    U.toastTimer = setTimeout(() => el.classList.remove('show'), 1500);
  }

  /* ── Tarot flourish ───────────────────────────────────────────── */
  function showTarot(kind) {
    const el = $id('tarot');
    const card = TAROT[kind];
    if (!el || !card) return;
    setText('tarot-num', card.num);
    setText('tarot-name', card.name);
    setText('tarot-line', card.line);
    el.dataset.kind = kind;
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(showTarot.timer);
    showTarot.timer = setTimeout(() => { el.classList.remove('show'); el.hidden = true; }, reducedMotion.matches ? 1800 : 2500);
  }

  /* ── Move recording ───────────────────────────────────────────── */
  function legalFromUci(list, uci) {
    for (let i = 0; i < list.length; i++) if (moveToUci(list[i]) === uci) return list[i];
    return null;
  }

  function makeHistoryEntry(move, san, fenBefore, keyBefore, fenAfter, undo) {
    return {
      move, undo, san,
      uci: moveToUci(move),
      color: move.c,
      capturedChar: move.captured || null,
      fenBefore, fenAfter, keyBefore,
      clockW: U.clock.w, clockB: U.clock.b,
      quality: null, sacrifice: false
    };
  }

  function recordMove(move) {
    clockFlush();
    const st = U.state;
    const san = toSan(st, move, U.allLegal);
    const fenBefore = toFen(st), keyBefore = positionKey(st);
    const undo = copyUndo(applyMove(st, move));
    const entry = makeHistoryEntry(move, san, fenBefore, keyBefore, toFen(st), undo);
    // sacrifice heuristic used by the "brilliant" marker
    if (PIECE_VALUES[move.t] >= 300 && isAttacked(st.board, move.to, otherColor(move.c))) {
      const capVal = move.captured ? PIECE_VALUES[move.captured.toLowerCase()] : 0;
      entry.sacrifice = PIECE_VALUES[move.t] > capVal + 100;
    }
    U.history.push(entry);
    U.positionKeys.push(positionKey(st));
    U.review = null; U.reviewState = null;
    U.lastMove = move;
    U.allLegal = legalMoves(st, st.turn);
    U.outcome = outcomeFor(st, U.positionKeys);
    if (clockActive()) {
      U.clock[move.c] += U.clock.inc;
      U.clock.running = true;
      U.clock.last = performance.now();
    }
    return entry;
  }

  function popHistory() {
    if (!U.history.length) return null;
    const e = U.history.pop();
    undoMove(U.state, e.move, e.undo);
    U.positionKeys.pop();
    U.clock.w = e.clockW;
    U.clock.b = e.clockB;
    return e;
  }

  function refreshLiveDerived() {
    U.allLegal = legalMoves(U.state, U.state.turn);
    U.outcome = outcomeFor(U.state, U.positionKeys);
    U.lastMove = U.history.length ? U.history[U.history.length - 1].move : null;
  }

  /* ── Evaluation bar + analysis panel ──────────────────────────── */
  function fmtWhiteEval(a) {
    if (!a) return '—';
    if (a.mate) return (a.mate > 0 ? '+M' : '-M') + Math.abs(a.mate);
    const cp = a.cp || 0;
    return (cp >= 0 ? '+' : '') + (cp / 100).toFixed(2);
  }

  function evalPercent(a) {
    if (!a) return 50;
    if (a.mate) return a.mate > 0 ? 100 : 0;
    const cp = clamp(a.cp || 0, -1500, 1500);
    return 100 / (1 + Math.exp(-cp / 320));
  }

  function updateEvalBar() {
    const bar = $id('eval-bar');
    if (!bar) return;
    const out = U.outcome;
    if (out && out.over) {
      const pct = out.winner === 'w' ? 100 : out.winner === 'b' ? 0 : 50;
      const text = out.winner === 'w' ? '1-0' : out.winner === 'b' ? '0-1' : '½-½';
      bar.style.setProperty('--eval-pct', pct.toFixed(1) + '%');
      bar.setAttribute('aria-label', 'Evaluation bar: game over, ' + text);
      bar.title = 'Game over: ' + text;
      return;
    }
    bar.style.setProperty('--eval-pct', evalPercent(U.analysis).toFixed(1) + '%');
    const text = U.analysis ? fmtWhiteEval(U.analysis) : 'level';
    bar.setAttribute('aria-label', 'Evaluation bar: ' + text + (U.analysis && U.analysis.mate ? ' (forced mate)' : ''));
    bar.title = 'Evaluation: ' + text;
  }

  function updateAnalysisPanel() {
    const evalText = $id('eval-text'), pv = $id('pv-line'), meta = $id('analysis-meta');
    if (!evalText) return;
    const out = U.outcome;
    if (out && out.over) {
      const short = out.type === 'checkmate' ? 'checkmate' : out.type === 'stalemate' ? 'stalemate'
        : out.type === 'threefold' ? 'threefold repetition' : out.type === 'fifty' ? 'fifty-move rule'
        : out.type === 'insufficient' ? 'insufficient material' : out.type === 'timeout' ? 'time forfeit'
        : out.type === 'resign' ? 'resignation' : 'draw agreed';
      evalText.textContent = resultTag(out) + ' · ' + short;
      if (pv) pv.textContent = 'Best line: —';
      if (meta) meta.textContent = 'Game over · ' + (out.winner === 'w' ? 'White wins' : out.winner === 'b' ? 'Black wins' : 'drawn');
      return;
    }
    const a = U.analysis;
    if (!a) {
      evalText.textContent = 'Evaluation —';
      if (pv) pv.textContent = 'Best line: —';
      if (meta) meta.textContent = 'In-house minimax · piece-square evaluation · alpha-beta + quiescence.';
      return;
    }
    if (a.mate) {
      evalText.textContent = fmtWhiteEval(a) + ' · ' + (a.mate > 0 ? 'White mates in ' : 'Black mates in ') + Math.abs(a.mate);
    } else {
      const cp = a.cp || 0;
      evalText.textContent = fmtWhiteEval(a) + ' · ' + (cp > 60 ? 'White is better' : cp < -60 ? 'Black is better' : 'Roughly level');
    }
    if (pv) pv.textContent = 'Best line: ' + (a.pvSan && a.pvSan.length ? a.pvSan.join(' ') : '—');
    if (meta) {
      const nodes = a.nodes >= 1000 ? (a.nodes / 1000).toFixed(1) + 'k' : String(a.nodes);
      meta.textContent = 'depth ' + a.depth + ' · ' + nodes + ' nodes · ' + a.timeMs + ' ms · piece-square evaluation, ' + sideName(a.turn) + ' to move';
    }
  }

  function updateQualityPanel() {
    const el = $id('quality-line');
    if (!el) return;
    el.className = 'ch-quality';
    const last = U.lastQuality;
    if (!last) { el.textContent = 'Make a move to read its verdict.'; return; }
    const q = last.q;
    el.classList.add('q-' + q.key);
    const who = U.mode === 'cpu' ? (last.entry.color === U.humanColor ? 'You' : 'Engine') : sideName(last.entry.color);
    el.textContent = who + ' · ' + last.entry.san + ' — ' + q.label + ' ' + q.glyph + (q.note ? ' · ' + q.note : '');
  }

  function whiteNumeric(a) {
    if (!a) return 0;
    if (!a.mate) return a.cp || 0;
    const base = 10000 + (60 - clamp(Math.abs(a.mate), 1, 60)) * 10;
    return a.mate > 0 ? base : -base;
  }

  function gradeEntry(entry, before, after) {
    const sign = entry.color === 'w' ? 1 : -1;
    const out = U.outcome;
    let q = null;
    if (out && out.over && out.type === 'checkmate' && out.winner === entry.color) {
      q = { key: 'mate', glyph: '✦', label: 'Checkmate', note: 'the thread closes' };
    } else if (before && after && before.depth >= 3 && after.depth >= 3) {
      // Verdicts need a trustworthy pair of searches: both sides of the move
      // must have reached at least three plies (plus quiescence).
      const delta = (whiteNumeric(after) - whiteNumeric(before)) * sign;
      const isBest = before.bestUci && before.bestUci === entry.uci;
      const missedMate = before.mate && before.mate * sign > 0 && !(after.mate && after.mate * sign > 0);
      let key, glyph, label;
      if (isBest && entry.sacrifice && delta >= -30 && !missedMate) { key = 'brilliant'; glyph = '!!'; label = 'Brilliant'; }
      else if (isBest && delta >= -35) { key = 'best'; glyph = '★'; label = 'Best'; }
      else if (delta >= -35) { key = 'good'; glyph = '✓'; label = 'Good'; }
      else if (delta >= -90) { key = 'inaccuracy'; glyph = '?!'; label = 'Inaccuracy'; }
      else if (delta >= -250) { key = 'mistake'; glyph = '?'; label = 'Mistake'; }
      else { key = 'blunder'; glyph = '??'; label = 'Blunder'; }
      if (missedMate && (key === 'best' || key === 'good' || key === 'inaccuracy')) { key = 'mistake'; glyph = '?'; label = 'Mistake'; }
      const cpDelta = Math.round(delta);
      const note = fmtWhiteEval(before) + ' → ' + fmtWhiteEval(after) + (missedMate ? ' · missed mate'
        : (Math.abs(cpDelta) >= 10 && Math.abs(delta) < 9000 ? ' (' + (cpDelta > 0 ? '+' : '') + (cpDelta / 100).toFixed(2) + ')' : ''));
      q = { key, glyph, label, delta, note };
    }
    if (q) {
      entry.quality = q;
      U.lastQuality = { entry, q };
      renderMoves();
      updateQualityPanel();
    }
  }

  /* Yield to the event loop without the 4 ms clamp on nested timers. */
  const yieldChannel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
  const yieldQueue = [];
  if (yieldChannel) {
    yieldChannel.port1.onmessage = () => {
      const resolve = yieldQueue.shift();
      if (resolve) resolve();
    };
  }
  function yieldToUI() {
    return new Promise(resolve => {
      if (yieldChannel) {
        yieldQueue.push(resolve);
        yieldChannel.port2.postMessage(0);
      } else {
        setTimeout(resolve, 0);
      }
    });
  }

  /* Search in short slices: a couple of root moves per macrotask keeps
     the page responsive while the engine thinks. */
  function analyzeAsync(state, options, isCancelled) {
    return new Promise(resolve => {
      const search = createSearch(state, options);
      const started = Date.now();
      function chunk() {
        if (isCancelled && isCancelled()) { resolve(null); return; }
        let guard = 0;
        while (!search.done && guard++ < 2) search.step();
        if (search.done) {
          if (isCancelled && isCancelled()) { resolve(null); return; }
          resolve(toAnalysis(state, search.result(), Date.now() - started));
          return;
        }
        yieldToUI().then(chunk);
      }
      yieldToUI().then(chunk);
    });
  }

  async function runAnalysis(opts) {
    if (!U.state) return null;
    if (U.outcome && U.outcome.over) {
      U.analysis = null;
      updateAnalysisPanel();
      updateEvalBar();
      return null;
    }
    const token = ++U.analysisToken;
    const snapshot = cloneState(U.state);
    const key = positionKey(snapshot);
    const options = opts || { maxDepth: 4, timeMs: 340 };
    const res = await analyzeAsync(snapshot, options, () => token !== U.analysisToken);
    if (!res || token !== U.analysisToken) return null;
    if (liveKey() !== key) return null;
    U.analysis = res;
    updateAnalysisPanel();
    updateEvalBar();
    return res;
  }

  /* ── Game flow ────────────────────────────────────────────────── */
  function syncControls() {
    const setPressed = (el, on) => {
      if (!el) return;
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-pressed', String(on));
    };
    const press = (sel, key, val) => document.querySelectorAll(sel).forEach(b => setPressed(b, b.dataset[key] === val));
    press('[data-mode]', 'mode', U.mode);
    press('[data-side]', 'side', U.humanColor);
    press('[data-board]', 'board', U.boardTheme);
    press('[data-view]', 'view', U.view);
    press('[data-clock]', 'clock', U.clockPreset);
    press('[data-elo-preset]', 'eloPreset', String(U.elo));
    [['tog-hints', 'hints'], ['tog-coords', 'coords'], ['tog-sound', 'sound'], ['tog-ink', 'ink']]
      .forEach(([id, key]) => setPressed($id(id), U.toggles[key]));
    const eloSlider = $id('elo-slider');
    if (eloSlider) eloSlider.value = String(U.elo);
    setText('elo-output', U.elo + ' · ' + eloTitle(U.elo));
    const opp = $id('opponent-panel'), puzzleBox = $id('puzzle-box');
    if (opp) opp.hidden = U.mode !== 'cpu';
    if (puzzleBox) puzzleBox.hidden = U.mode !== 'puzzle';
    setText('mode-note', U.mode === 'cpu'
      ? (U.humanColor === 'w' ? 'You play White against the engine.' : 'You play Black; the engine opens for White.')
      : U.mode === 'local' ? 'Two players, one board; clocks (if any) run for whoever is to move.'
      : 'Curated trials of the Sequence: find the move, the book replies.');
  }

  function updateButtons() {
    const over = !!(U.outcome && U.outcome.over);
    const h = U.history.length, reviewAt = U.review == null ? h : U.review;
    const setDisabled = (id, off) => { const el = $id(id); if (el) el.disabled = !!off; };
    setDisabled('btn-undo', !isPuzzle() && !h);
    setDisabled('btn-resign', over || isPuzzle());
    setDisabled('btn-draw', over || isPuzzle());
    setDisabled('nav-first', !h || reviewAt <= 0);
    setDisabled('nav-prev', !h || reviewAt <= 0);
    setDisabled('nav-next', !h || reviewAt >= h);
    setDisabled('nav-last', !h || !isReviewing());
    setText('btn-new', isPuzzle() ? 'Retry' : 'New');
  }

  function renderCaptures() {
    const byWhite = [], byBlack = [];
    for (const e of U.history) {
      if (!e.capturedChar) continue;
      (e.color === 'w' ? byWhite : byBlack).push(e.capturedChar);
    }
    const order = { q: 0, r: 1, b: 2, n: 3, p: 4 };
    const sort = list => list.slice().sort((a, b) => (order[a.toLowerCase()] || 9) - (order[b.toLowerCase()] || 9));
    const paint = (id, list) => {
      setText(id, list.length
        ? list.map(ch => isWhitePiece(ch) ? GLYPH_EMPTY[ch.toLowerCase()] : PIECE_GLYPHS[ch.toLowerCase()]).join(' ') + ' '
        : '—');
    };
    paint('caps-by-white', sort(byWhite));
    paint('caps-by-black', sort(byBlack));
    const sum = list => list.reduce((acc, ch) => acc + (PIECE_VALUES[ch.toLowerCase()] || 0), 0);
    const diffW = Math.round((sum(byWhite) - sum(byBlack)) / 100 * 10) / 10;
    setText('caps-diff-white', diffW > 0 ? '+' + diffW : '');
    setText('caps-diff-black', diffW < 0 ? '+' + (-diffW) : '');
  }

  const GLYPH_EMPTY = { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' };

  function renderMoves() {
    const list = $id('move-list');
    if (!list) return;
    setText('tab-moves-count', String(U.history.length));
    const emptyNote = $id('moves-empty');
    list.textContent = '';
    if (emptyNote) emptyNote.hidden = U.history.length > 0;
    if (!U.history.length) return;
    let start;
    try { start = parseFen(U.startFen); } catch (_) { start = parseFen(START_FEN); }
    const offset = start.turn === 'w' ? 0 : 1;
    const currentPly = U.review == null ? U.history.length : U.review;
    let row = null, lastNumber = -1;
    for (let i = 0; i < U.history.length; i++) {
      const e = U.history[i], ply = i + 1;
      const number = start.fullmove + Math.floor((i + offset) / 2);
      if (number !== lastNumber) {
        row = document.createElement('li');
        row.className = 'ch-move-row';
        const num = document.createElement('span');
        num.className = 'ch-move-num';
        num.textContent = number + '.';
        row.appendChild(num);
        list.appendChild(row);
        lastNumber = number;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ch-move';
      btn.dataset.ply = String(ply);
      btn.textContent = e.san;
      if (e.quality) {
        btn.classList.add('q-' + e.quality.key);
        btn.title = e.quality.label + (e.quality.note ? ' — ' + e.quality.note : '');
        const glyph = document.createElement('span');
        glyph.className = 'ch-move-q';
        glyph.textContent = e.quality.glyph;
        glyph.setAttribute('aria-label', e.quality.label);
        btn.appendChild(glyph);
      }
      if (ply === currentPly) { btn.classList.add('is-current'); btn.setAttribute('aria-current', 'true'); }
      btn.addEventListener('click', () => setReview(ply >= U.history.length ? null : ply));
      row.appendChild(btn);
    }
    const cur = list.querySelector('.is-current');
    if (cur && cur.scrollIntoView) try { cur.scrollIntoView({ block: 'nearest' }); } catch (_) {}
  }

  function setReview(index) {
    const h = U.history.length;
    U.review = null;
    U.reviewState = null;
    if (index != null && index < h) {
      const idx = clamp(index, 0, h);
      try {
        U.review = idx;
        U.reviewState = idx === 0 ? parseFen(U.startFen) : parseFen(U.history[idx - 1].fenAfter);
      } catch (_) { U.review = null; U.reviewState = null; }
    }
    U.selected = null;
    U.legal = [];
    U.hover = null;
    updateAll();
  }

  function navReview(delta) {
    if (!U.history.length) return;
    const h = U.history.length, cur = U.review == null ? h : U.review;
    const next = clamp(cur + delta, 0, h);
    setReview(next >= h ? null : next);
  }

  function updatePgnAndFen() {
    const pgnBox = $id('pgn-box'), fenInput = $id('fen-input');
    if (pgnBox && document.activeElement !== pgnBox) pgnBox.value = currentPgn();
    if (fenInput && document.activeElement !== fenInput) fenInput.value = toFen(U.state);
  }

  function currentPgn() {
    const cpu = U.mode === 'cpu';
    const meta = {
      event: 'Fog Board Casual', site: 'Atlas — The Fog Board',
      white: cpu ? (U.humanColor === 'w' ? 'You' : 'Engine (' + U.elo + ')') : 'White',
      black: cpu ? (U.humanColor === 'b' ? 'You' : 'Engine (' + U.elo + ')') : 'Black'
    };
    if (isPuzzle() && U.puzzle) meta.event = 'Sequence of 64 Squares — ' + PUZZLES[U.puzzle.index].title;
    try { return buildPgn(meta, U.startFen, U.history, resultTag(U.outcome)); } catch (_) { return ''; }
  }

  function updateAll() {
    updateStatus();
    renderMoves();
    renderCaptures();
    renderClocks();
    updateButtons();
    updateAnalysisPanel();
    updateEvalBar();
    updatePgnAndFen();
    syncControls();
    if (isPuzzle()) renderPuzzlePanel();
    renderStats();
    redraw();
  }

  function scheduleAutoRedraw(ms) {
    clearTimeout(autoRedrawTimer);
    autoRedrawTimer = setTimeout(() => redraw(), ms);
  }

  /* ── Right-column tabs ────────────────────────────────────────── */
  const TAB_ORDER = ['analysis', 'moves', 'archive'];

  function showTab(name, focus) {
    const active = TAB_ORDER.indexOf(name) >= 0 ? name : 'analysis';
    U.tab = active;
    document.querySelectorAll('.ch-tab').forEach(tab => {
      const on = tab.id === 'tab-' + active;
      tab.classList.toggle('is-on', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      const pane = $id(tab.getAttribute('aria-controls'));
      if (pane) pane.hidden = !on;
    });
    if (focus) { const el = $id('tab-' + active); if (el) el.focus(); }
  }

  function initTabs() {
    document.querySelectorAll('.ch-tab').forEach(tab => {
      const name = tab.id.replace(/^tab-/, '');
      tab.addEventListener('click', () => showTab(name));
      tab.addEventListener('keydown', e => {
        const i = TAB_ORDER.indexOf(name);
        let next = -1;
        if (e.key === 'ArrowRight') next = (i + 1) % TAB_ORDER.length;
        else if (e.key === 'ArrowLeft') next = (i + TAB_ORDER.length - 1) % TAB_ORDER.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = TAB_ORDER.length - 1;
        if (next < 0) return;
        e.preventDefault();
        e.stopPropagation();
        showTab(TAB_ORDER[next], true);
      });
    });
  }

  /* ── Interaction ──────────────────────────────────────────────── */
  function clearSelection() { U.selected = null; U.legal = []; redraw(); }

  function selectSquare(r, c) {
    U.selected = { r, c };
    U.legal = U.allLegal.filter(m => m.from === r * 8 + c && m.c === U.state.turn);
    redraw();
  }

  function openPromotion(choices) {
    U.promo = choices;
    const modal = $id('promo-modal');
    if (!modal) return;
    U.promoReturn = document.activeElement;
    modal.hidden = false;
    const first = modal.querySelector('.ch-promo-btn');
    if (first) first.focus();
    redraw();
  }

  function closePromotion(restoreFocus) {
    U.promo = null;
    const modal = $id('promo-modal');
    if (modal) modal.hidden = true;
    if (restoreFocus !== false) {
      const target = U.promoReturn && document.contains(U.promoReturn) ? U.promoReturn : canvas;
      if (target && target.focus) { try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); } }
    }
  }

  function commitMove(move) {
    U.selected = null;
    U.legal = [];
    if (isPuzzle()) handlePuzzleMove(move);
    else playMove(move);
  }

  /* Commit a legal move landing on `idx`; true when the click was consumed. */
  function commitTarget(idx) {
    const targets = U.legal.filter(m => m.to === idx);
    if (!targets.length) return false;
    if (targets.length > 1 && targets[0].promo) { openPromotion(targets); return true; }
    U.selected = null;
    U.legal = [];
    commitMove(targets[0]);
    return true;
  }

  function handleSquare(r, c) {
    if (isReviewing()) { setReview(null); announce('Back to the live position.'); return; }
    if (!canInteract()) return;
    const idx = r * 8 + c, piece = U.state.board[idx];
    if (U.selected && commitTarget(idx)) return;
    if (piece && pieceColor(piece) === U.state.turn) {
      if (U.selected && U.selected.r === r && U.selected.c === c) clearSelection();
      else selectSquare(r, c);
      return;
    }
    if (U.selected) clearSelection();
  }

  function playMove(move) {
    if (!move) return;
    // if the clock ran out on this very turn, the flag stands and the move is void
    clockFlush();
    if (U.outcome && U.outcome.over) { updateAll(); return; }
    const before = U.analysis && U.analysis.key === liveKey() ? U.analysis : null;
    const entry = recordMove(move);
    moveSound(move, entry);
    if (entry.capturedChar) pushToast('Captured · ' + sideName(otherColor(move.c)) + ' ' + PIECE_NAMES[move.captured.toLowerCase()]);
    U.lastQuality = null;
    updateAll();
    if (U.outcome && U.outcome.over) {
      U.analysis = null;
      handleGameOver();
      if (before) gradeEntry(entry, before, null);
      updateAll();
      return;
    }
    if (U.mode === 'cpu' && U.state.turn !== U.humanColor) scheduleCpuTurn();
    runAnalysisAndGrade(entry, before);
  }

  async function runAnalysisAndGrade(entry, before) {
    const analysis = await runAnalysis();
    if (entry && before && analysis) gradeEntry(entry, before, analysis);
    updateAll();
  }

  function scheduleCpuTurn() {
    const token = ++U.searchToken;
    U.thinking = true;
    updateStatus();
    redraw();
    setTimeout(async () => {
      if (token !== U.searchToken) return;
      const snapshot = cloneState(U.state);
      const cfg = eloConfig(U.elo);
      let move = null;
      try {
        if (cfg.blunder && Math.random() < cfg.blunder) {
          const legal = legalMoves(snapshot, snapshot.turn);
          if (legal.length) {
            const caps = legal.filter(m => m.captured);
            const pool = caps.length && Math.random() < 0.55 ? caps : legal;
            move = pool[Math.floor(Math.random() * pool.length)];
          }
        }
        if (!move) {
          const res = await analyzeAsync(snapshot, { maxDepth: cfg.depth, timeMs: cfg.timeMs, noise: cfg.noise }, () => token !== U.searchToken);
          if (token !== U.searchToken) return;
          if (res && res.bestUci) move = legalFromUci(U.allLegal, res.bestUci);
        }
      } catch (err) { console.error('Engine move failed', err); }
      if (token !== U.searchToken) return;
      U.thinking = false;
      if (!move) {
        U.outcome = outcomeFor(U.state, U.positionKeys);
        updateAll();
        return;
      }
      playMove(move);
    }, 220);
  }

  function handleGameOver() {
    const out = U.outcome;
    if (!out || !out.over) return;
    U.thinking = false;
    U.searchToken++;
    clockFlush();
    if (isPuzzle()) return;
    // Record only genuine games: imported PGNs and hand-loaded FENs are
    // marked recorded up-front so they never inflate the stats.
    if (!U.recorded) {
      U.recorded = true;
      if (U.mode === 'cpu') {
        const s = U.stats;
        s.games++;
        if (out.winner === U.humanColor) {
          s.wins++; s.streak++; s.bestStreak = Math.max(s.bestStreak, s.streak);
        } else if (out.winner === null) { s.draws++; s.streak = 0; }
        else { s.losses++; s.streak = 0; }
        saveStats();
        renderStats();
      }
    }
    // tarot flourish for every finished game (puzzles show their own)
    const kind = out.winner === null ? 'draw' : U.mode === 'cpu' ? (out.winner === U.humanColor ? 'win' : 'loss') : 'win';
    showTarot(kind);
    Sound.end();
  }

  /* Shared reset for new games, trials and imported positions. */
  function resetTransient() {
    closePromotion(false);
    Object.assign(U, {
      history: [], positionKeys: [positionKey(U.state)], lastMove: null,
      review: null, reviewState: null, selected: null, legal: [], hover: null, drag: null,
      outcome: null, analysis: null, lastQuality: null, hintArrow: null,
      ink: [], wrongUntil: 0, recorded: false
    });
    U.allLegal = legalMoves(U.state, U.state.turn);
  }

  function newGame(opts) {
    opts = opts || {};
    U.searchToken++;
    U.analysisToken++;
    U.thinking = false;
    if (isPuzzle()) {
      loadPuzzle(U.puzzle ? U.puzzle.index : 0);
      return;
    }
    const startFen = opts.fen || START_FEN;
    try {
      U.state = parseFen(startFen);
    } catch (err) {
      announce('Cannot use that position: ' + err.message);
      return;
    }
    U.startFen = startFen;
    resetUndoPool();
    resetTransient();
    if (U.mode === 'cpu' && !opts.fen) U.orientation = U.humanColor;
    U.cursor = defaultCursor();
    resetClocks();
    updateAll();
    updateQualityPanel();
    if (U.mode === 'cpu' && U.state.turn !== U.humanColor) scheduleCpuTurn();
    runAnalysis();
  }

  function undoMoveUI() {
    if (isPuzzle()) { loadPuzzle(U.puzzle ? U.puzzle.index : 0); announce('Trial reset.'); return; }
    if (!U.history.length) return;
    U.searchToken++;
    U.analysisToken++;
    U.thinking = false;
    clockFlush();
    closePromotion(false);
    let removed = 0;
    if (U.mode === 'cpu') {
      while (U.history.length && (removed === 0 || U.state.turn !== U.humanColor)) {
        popHistory();
        if (++removed > 3) break;
      }
    } else {
      popHistory();
    }
    U.review = null; U.reviewState = null; U.selected = null; U.legal = [];
    U.hover = null; U.hintArrow = null; U.lastQuality = null; U.analysis = null; U.recorded = false;
    refreshLiveDerived();
    updateAll();
    updateQualityPanel();
    announce('Undone — ' + statusText());
    runAnalysis();
  }

  function flipBoard() {
    U.orientation = U.orientation === 'w' ? 'b' : 'w';
    U.cursor = defaultCursor();
    savePrefs();
    updateAll();
  }

  function resignGame() {
    if (U.outcome && U.outcome.over) return;
    if (isPuzzle()) { announce('Trials are not resigned — press Retry or pick another.'); return; }
    const loser = U.mode === 'cpu' ? U.humanColor : U.state.turn;
    U.searchToken++;
    U.analysisToken++;
    U.thinking = false;
    U.outcome = { over: true, type: 'resign', winner: otherColor(loser), check: false, moves: [] };
    handleGameOver();
    updateAll();
  }

  function offerDraw() {
    if (U.outcome && U.outcome.over) return;
    if (isPuzzle()) { announce('Trials are won, not agreed.'); return; }
    if (U.mode === 'local') {
      U.outcome = { over: true, type: 'agreement', winner: null, check: false, moves: [] };
      handleGameOver();
      updateAll();
      return;
    }
    const a = U.analysis;
    const close = a && a.key === liveKey() && (a.mate ? false : Math.abs(a.cp || 0) <= 90);
    if (close || insufficientMaterial(U.state.board)) {
      U.searchToken++;
      U.analysisToken++;
      U.thinking = false;
      U.outcome = { over: true, type: 'agreement', winner: null, check: false, moves: [] };
      handleGameOver();
      updateAll();
      announce('The engine accepts the draw.');
    } else {
      announce('The engine declines — the fog still smells blood.');
    }
  }

  /* ── Hints ────────────────────────────────────────────────────── */
  async function showHint() {
    if (isPuzzle()) { puzzleHint(); return; }
    if (U.outcome && U.outcome.over) { announce('The game is over — press N for a new game.'); return; }
    if (U.thinking) { announce('Wait for the engine to finish its thought.'); return; }
    if (U.review != null) setReview(null);
    let a = U.analysis && U.analysis.key === liveKey() ? U.analysis : null;
    if (!a) {
      announce('Consulting the fog…');
      a = await runAnalysis({ maxDepth: 4, timeMs: 450 });
    }
    if (!a || !a.bestUci) { announce('No hint available for this position.'); return; }
    const move = legalFromUci(U.allLegal, a.bestUci);
    if (!move) return;
    U.hintArrow = { from: move.from, to: move.to, until: Date.now() + 6000 };
    redraw();
    let san = a.bestUci;
    try { san = toSan(U.state, move, U.allLegal); } catch (_) {}
    announce('Hint: ' + san + '.');
    scheduleAutoRedraw(6200);
    setTimeout(() => {
      if (U.hintArrow && Date.now() >= U.hintArrow.until) { U.hintArrow = null; redraw(); }
    }, 6150);
  }

  /* ── Puzzle mode ──────────────────────────────────────────────── */
  function currentPuzzle() { return U.puzzle ? (PUZZLES[U.puzzle.index] || null) : null; }

  function goalLabel(p) {
    if (p.goal === 'mate') {
      return p.mateIn === 1 ? 'Goal · find the mating move (mate in 1)' : 'Goal · find the forced mate in ' + p.mateIn;
    }
    if (p.goal === 'material') return 'Goal · ' + p.verdict.toLowerCase();
    if (p.goal === 'draw') return 'Goal · ' + sideName(p.side) + ' to move — force a draw';
    return 'Goal · ' + sideName(p.side) + ' to move — ' + p.verdict.toLowerCase();
  }

  function renderPuzzlePanel() {
    const p = currentPuzzle(), select = $id('puzzle-select');
    if (!p) return;
    if (select) {
      if (select.options.length !== PUZZLES.length) {
        select.textContent = '';
        PUZZLES.forEach((_, i) => {
          const opt = document.createElement('option');
          opt.value = String(i);
          select.appendChild(opt);
        });
      }
      PUZZLES.forEach((pz, i) => {
        select.options[i].textContent = (U.stats.puzzlesSolved[pz.id] ? '✓ ' : '') + String(i + 1).padStart(2, '0') + ' · ' + pz.title + ' — ' + pz.theme;
      });
      select.value = String(U.puzzle.index);
    }
    setText('puzzle-title', p.title);
    setText('puzzle-theme', p.theme + ' · ' + (p.mateIn ? 'mate in ' + p.mateIn : p.goal));
    setText('puzzle-goal', goalLabel(p));
    setText('puzzle-summary', p.summary);
    const fb = $id('puzzle-feedback');
    if (!fb) return;
    if (U.puzzle && U.puzzle.solved) {
      fb.classList.remove('is-wrong');
      fb.classList.add('is-solved');
      fb.textContent = p.verdict + (U.puzzle.attempts ? ' (after ' + (U.puzzle.attempts + 1) + ' tries)' : ' — first try.');
    } else if (!fb.textContent) {
      fb.classList.remove('is-wrong', 'is-solved');
      fb.textContent = 'Press H for a hint.';
    }
  }

  function loadPuzzle(index) {
    if (!PUZZLES.length) { announce('No trials are loaded.'); return; }
    const n = PUZZLES.length;
    const idx = ((Number(index) || 0) % n + n) % n;
    const p = PUZZLES[idx];
    Object.assign(U, { mode: 'puzzle', savedPuzzle: idx, thinking: false });
    U.searchToken++;
    U.analysisToken++;
    U.puzzle = { index: idx, cursor: 0, hints: 0, attempts: 0, solved: false };
    try {
      U.state = parseFen(p.fen);
    } catch (err) {
      console.error('Bad puzzle FEN', p.id, err);
      announce('This trial cannot be loaded: ' + err.message);
      return;
    }
    U.startFen = p.fen;
    resetUndoPool();
    resetTransient();
    U.orientation = p.side;
    U.cursor = defaultCursor();
    resetClocks();
    puzzleFeedback('Press H for a hint.', '');
    savePrefs();
    updateAll();
    updateQualityPanel();
    announce('Trial ' + (idx + 1) + ' of ' + n + ': ' + p.title + ' — ' + sideName(p.side) + ' to move. ' + goalLabel(p) + '.');
    runAnalysis({ maxDepth: 3, timeMs: 220 });
  }

  function puzzleFeedback(text, cls) {
    const fb = $id('puzzle-feedback');
    if (!fb) return;
    fb.classList.remove('is-wrong', 'is-solved');
    if (cls) fb.classList.add(cls);
    fb.textContent = text;
  }

  function flashWrong() {
    U.wrongUntil = Date.now() + 420;
    redraw();
    scheduleAutoRedraw(460);
  }

  function moveSound(move, entry) {
    if (entry.capturedChar) {
      Sound.capture();
      if (move.capturedSq >= 0) spawnInk(move.capturedSq);
    } else Sound.move();
    if (U.outcome && U.outcome.check) Sound.check();
  }

  function handlePuzzleMove(move) {
    const p = currentPuzzle();
    if (!p || !U.puzzle) return;
    const expected = p.moves[U.puzzle.cursor];
    if (moveToUci(move) !== expected) {
      U.puzzle.attempts++;
      Sound.wrong();
      flashWrong();
      const fbText = U.puzzle.hints === 0
        ? 'Not the thread — look for checks, captures and threats. Press H for a hint.'
        : U.puzzle.hints === 1 ? 'Still not it. Read the hint again, or press H twice more.'
        : 'Not that one — the full move is shown above.';
      puzzleFeedback(fbText, 'is-wrong');
      announce('Not the thread. ' + fbText);
      U.selected = null;
      U.legal = [];
      redraw();
      return;
    }
    const entry = recordMove(move);
    U.puzzle.cursor++;
    moveSound(move, entry);
    U.lastQuality = null;
    updateAll();
    if (U.puzzle.cursor >= p.moves.length) { puzzleSolved(); return; }
    // book reply
    U.thinking = true;
    updateStatus();
    redraw();
    const token = ++U.searchToken;
    setTimeout(() => {
      if (token !== U.searchToken || U.mode !== 'puzzle' || !U.puzzle) return;
      U.thinking = false;
      const replyUci = p.moves[U.puzzle.cursor];
      const reply = legalFromUci(U.allLegal, replyUci);
      if (!reply) {
        console.warn('Puzzle reply missing', replyUci);
        updateAll();
        return;
      }
      const replyEntry = recordMove(reply);
      U.puzzle.cursor++;
      moveSound(reply, replyEntry);
      if (U.puzzle.cursor >= p.moves.length) { puzzleSolved(); return; }
      updateAll();
      announce(sideName(U.state.turn) + ' to move — ' + p.title + '.');
    }, 460);
  }

  function puzzleSolved() {
    const p = currentPuzzle();
    if (!p || !U.puzzle) return;
    U.puzzle.solved = true;
    U.thinking = false;
    U.searchToken++;
    if (!U.stats.puzzlesSolved[p.id]) {
      U.stats.puzzlesSolved[p.id] = true;
      saveStats();
    }
    puzzleFeedback(p.verdict + ' — ' + p.title + ' solved' + (U.puzzle.attempts ? ' after ' + (U.puzzle.attempts + 1) + ' tries.' : ' first try.'), 'is-solved');
    Sound.end();
    showTarot('puzzle');
    U.outcome = outcomeFor(U.state, U.positionKeys);
    U.lastQuality = { entry: U.history[U.history.length - 1], q: { key: 'mate', glyph: '!', label: 'Trial solved', note: p.verdict } };
    updateAll();
    updateQualityPanel();
    announce('Trial complete: ' + p.verdict + '. ' + p.summary);
  }

  function puzzleHint() {
    const p = currentPuzzle();
    if (!p || !U.puzzle) return;
    if (U.puzzle.solved) { announce('Trial already solved — press Next for another.'); return; }
    U.puzzle.hints = Math.min(3, U.puzzle.hints + 1);
    const expected = p.moves[U.puzzle.cursor];
    let text;
    if (U.puzzle.hints === 1) {
      text = p.hint;
    } else if (U.puzzle.hints === 2) {
      const from = expected.slice(0, 2);
      text = 'Move the piece standing on ' + from + ' — press H again to see the whole move.';
      U.hintArrow = { from: squareIndex(from), to: -1, until: Date.now() + 6000 };
      redraw();
    } else {
      const m = legalFromUci(U.allLegal, expected);
      text = 'Solution: ' + (m ? toSan(U.state, m, U.allLegal) : expected) + '.';
      if (m) {
        U.hintArrow = { from: m.from, to: m.to, until: Date.now() + 6000 };
        redraw();
      }
    }
    puzzleFeedback(text, '');
    announce('Hint: ' + text);
    setTimeout(() => {
      if (U.hintArrow && Date.now() >= U.hintArrow.until) { U.hintArrow = null; redraw(); }
    }, 6150);
  }

  /* ── Mode switching ───────────────────────────────────────────── */
  function setMode(mode) {
    if (mode === U.mode) return;
    U.mode = mode;
    U.searchToken++;
    U.analysisToken++;
    U.thinking = false;
    savePrefs();
    if (mode === 'puzzle') { loadPuzzle(U.savedPuzzle || 0); return; }
    if (mode === 'cpu') U.orientation = U.humanColor;
    newGame();
  }

  /* ── Record panel ─────────────────────────────────────────────── */
  function renderStats() {
    const s = U.stats;
    setText('stat-games', String(s.games));
    setText('stat-wins', String(s.wins));
    setText('stat-losses', String(s.losses));
    setText('stat-draws', String(s.draws));
    setText('stat-streak', s.streak ? s.streak + ' win' + (s.streak === 1 ? '' : 's') + (s.bestStreak > s.streak ? ' (best ' + s.bestStreak + ')' : '') : '0');
    const solved = Object.keys(s.puzzlesSolved).length;
    setText('stat-puzzles', solved + ' / ' + PUZZLES.length);
    setText('record-brief', s.games + ' game' + (s.games === 1 ? '' : 's') + ' · ' + solved + '/' + PUZZLES.length + ' trials');
  }

  /* ── Clipboard / download / import ────────────────────────────── */
  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function downloadPgn(text) {
    try {
      const blob = new Blob([text], { type: 'application/x-chess-pgn' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'atlas-fog-board-' + new Date().toISOString().slice(0, 10) + '.pgn';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      announce('PGN downloaded.');
    } catch (_) {
      announce('Download failed — copy the PGN instead.');
    }
  }

  function importPgnText(text) {
    let parsed;
    try { parsed = parsePgn(text); } catch (err) { announce('PGN could not be read: ' + err.message); return; }
    if (!parsed.moves.length) { announce('That PGN has no moves in it.'); return; }
    resetUndoPool();
    Object.assign(U, { mode: 'local', startFen: parsed.startFen, state: parseFen(parsed.startFen), thinking: false });
    U.searchToken++;
    U.analysisToken++;
    resetTransient();
    U.recorded = true; // imported games do not count towards the record
    for (let i = 0; i < parsed.moves.length; i++) {
      const san = parsed.moves[i];
      const move = parseSan(U.state, san);
      if (!move) {
        announce('PGN stopped at move ' + (i + 1) + ' (' + san + ') — imported the first ' + i + ' moves.');
        break;
      }
      const entrySan = toSan(U.state, move, U.allLegal);
      const fenBefore = toFen(U.state), keyBefore = positionKey(U.state);
      const undo = copyUndo(applyMove(U.state, move));
      U.history.push(makeHistoryEntry(move, entrySan, fenBefore, keyBefore, toFen(U.state), undo));
      U.positionKeys.push(positionKey(U.state));
      U.lastMove = move;
      U.allLegal = legalMoves(U.state, U.state.turn);
    }
    U.outcome = outcomeFor(U.state, U.positionKeys);
    U.cursor = defaultCursor();
    resetClocks();
    savePrefs();
    updateAll();
    updateQualityPanel();
    announce('PGN loaded — ' + U.history.length + ' moves, local play.');
    if (U.outcome.over) handleGameOver();
    runAnalysis();
  }

  function loadFenText(text) {
    const fen = String(text || '').trim();
    if (!fen) { announce('Paste a FEN first.'); return; }
    let st;
    try { st = parseFen(fen); } catch (err) { announce('That FEN is not legal: ' + err.message); return; }
    if (U.mode === 'puzzle') U.mode = 'local';
    Object.assign(U, { startFen: fen, thinking: false, state: st });
    U.searchToken++;
    U.analysisToken++;
    resetUndoPool();
    resetTransient();
    U.recorded = true;
    U.outcome = outcomeFor(U.state, U.positionKeys);
    resetClocks();
    savePrefs();
    updateAll();
    updateQualityPanel();
    if (U.outcome.over) {
      handleGameOver();
      updateAll();
    } else {
      announce('Position loaded — ' + sideName(U.state.turn) + ' to move.');
      if (U.mode === 'cpu' && U.state.turn !== U.humanColor) scheduleCpuTurn();
      runAnalysis();
    }
  }

  /* ── Pointer + keyboard on the board ──────────────────────────── */
  function onPointerDown(e) {
    if ((e.button !== undefined && e.button !== 0) || !canvas) return;
    e.preventDefault();
    Sound.ensure();
    canvas.dataset.focusBy = 'pointer';
    try { canvas.focus({ preventScroll: true }); } catch (_) { canvas.focus(); }
    const sq = locateSquare(e.clientX, e.clientY);
    if (!sq) return;
    U.cursor = sq;
    if (isReviewing()) { setReview(null); announce('Back to the live position.'); return; }
    if (!canInteract()) return;
    const idx = sq.r * 8 + sq.c, piece = U.state.board[idx];
    if (piece && pieceColor(piece) === U.state.turn) {
      const wasSelected = !!(U.selected && U.selected.r === sq.r && U.selected.c === sq.c);
      U.downWasSelected = wasSelected;
      if (!wasSelected) selectSquare(sq.r, sq.c);
      if (U.legal.length || wasSelected) {
        const rel = relPos(e);
        U.drag = { from: idx, x: rel.x, y: rel.y, active: false, pointerId: e.pointerId };
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        redraw();
      }
      return;
    }
    handleSquare(sq.r, sq.c);
  }

  function onPointerMove(e) {
    if (!canvas) return;
    if (U.drag) {
      const rel = relPos(e);
      if (!U.drag.active && Math.hypot(rel.x - U.drag.x, rel.y - U.drag.y) > 7) U.drag.active = true;
      if (U.drag.active) { U.drag.x = rel.x; U.drag.y = rel.y; redraw(); }
      return;
    }
    if (e.pointerType === 'touch') return;
    const sq = locateSquare(e.clientX, e.clientY), prev = U.hover;
    if ((!sq && !prev) || (sq && prev && sq.r === prev.r && sq.c === prev.c)) return;
    U.hover = sq;
    redraw();
  }

  function onPointerUp(e) {
    if (!canvas || !U.drag) return;
    const drag = U.drag;
    U.drag = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    if (drag.active) {
      const sq = locateSquare(e.clientX, e.clientY);
      if (sq && commitTarget(sq.r * 8 + sq.c)) return;
      clearSelection();
      return;
    }
    if (U.downWasSelected) clearSelection();
    else redraw();
  }

  function onPointerCancel() {
    if (U.drag) { U.drag = null; redraw(); }
  }

  function onCanvasKeyDown(e) {
    if (canvas) canvas.dataset.focusBy = 'key';
    const key = e.key;
    if (key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (U.promo) closePromotion();
      else if (isReviewing()) setReview(null);
      else if (U.selected) clearSelection();
      return;
    }
    const dirs = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (dirs[key]) {
      e.preventDefault();
      e.stopPropagation();
      if (isReviewing()) {
        if (key === 'ArrowLeft') navReview(-1);
        else if (key === 'ArrowRight') navReview(1);
        return;
      }
      if (!U.cursor) U.cursor = defaultCursor();
      const d = dirs[key];
      U.cursor = { r: clamp(U.cursor.r + d[0], 0, 7), c: clamp(U.cursor.c + d[1], 0, 7) };
      redraw();
      return;
    }
    if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (isReviewing()) { setReview(null); announce('Back to the live position.'); return; }
      if (!U.cursor) U.cursor = defaultCursor();
      handleSquare(U.cursor.r, U.cursor.c);
      return;
    }
    if (key === 'Home') { e.preventDefault(); e.stopPropagation(); setReview(0); }
    if (key === 'End') { e.preventDefault(); e.stopPropagation(); setReview(null); }
  }

  function bindBoard() {
    if (!canvas) return;
    const onCanvas = (ev, fn) => canvas.addEventListener(ev, fn);
    onCanvas('pointerdown', onPointerDown);
    onCanvas('pointermove', onPointerMove);
    onCanvas('pointerup', onPointerUp);
    onCanvas('pointercancel', onPointerCancel);
    onCanvas('pointerleave', () => { if (U.hover) { U.hover = null; redraw(); } });
    onCanvas('keydown', onCanvasKeyDown);
    onCanvas('focus', redraw);
    onCanvas('blur', () => { delete canvas.dataset.focusBy; redraw(); });
    onCanvas('contextmenu', e => e.preventDefault());
    if ('ResizeObserver' in window) {
      try { new ResizeObserver(() => redraw()).observe(canvas); } catch (_) {}
    }
    window.addEventListener('resize', redraw);
    window.addEventListener('load', redraw);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => redraw()).catch(() => {});
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', redraw);
    }
  }

  function setElo(value) {
    U.elo = clamp(Math.round(Number(value) || 1400), 600, 2400);
    const slider = $id('elo-slider');
    if (slider && Number(slider.value) !== U.elo) slider.value = String(U.elo);
    setText('elo-output', U.elo + ' · ' + eloTitle(U.elo));
    document.querySelectorAll('[data-elo-preset]').forEach(b => {
      const on = Number(b.dataset.eloPreset) === U.elo;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    savePrefs();
  }

  function bindControls() {
    const on = (id, event, fn) => { const el = $id(id); if (el) el.addEventListener(event, fn); };

    // modes + side + Elo
    document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
    document.querySelectorAll('[data-side]').forEach(b => b.addEventListener('click', () => {
      const side = b.dataset.side === 'b' ? 'b' : 'w';
      if (side === U.humanColor) return;
      U.humanColor = side;
      savePrefs();
      if (U.mode === 'cpu') newGame(); else updateAll();
    }));
    const slider = $id('elo-slider');
    if (slider) {
      const onElo = () => setElo(Number(slider.value));
      slider.addEventListener('input', onElo);
      slider.addEventListener('change', onElo);
    }
    document.querySelectorAll('[data-elo-preset]').forEach(b => b.addEventListener('click', () => setElo(Number(b.dataset.eloPreset))));

    // board theme + view
    document.querySelectorAll('[data-board]').forEach(b => b.addEventListener('click', () => {
      const key = b.dataset.board;
      if (!BOARD_THEMES[key]) return;
      U.boardTheme = key;
      applyBoardThemeVars();
      savePrefs();
      syncControls();
      redraw();
      if (!isPuzzle() && U.history.length) renderMoves();
    }));
    document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
      U.view = b.dataset.view === '3d' ? '3d' : '2d';
      savePrefs();
      syncControls();
      redraw();
    }));

    // toggles
    [['tog-hints', 'hints', redraw], ['tog-coords', 'coords', redraw], ['tog-ink', 'ink'], ['tog-sound', 'sound']]
      .forEach(([id, key, after]) => on(id, 'click', () => {
        U.toggles[key] = !U.toggles[key];
        if (key === 'sound') {
          Sound.enabled = U.toggles.sound;
          if (Sound.enabled) { Sound.ensure(); Sound.move(); }
        }
        savePrefs();
        syncControls();
        if (after) after();
      }));

    // clock presets + pause
    document.querySelectorAll('[data-clock]').forEach(b => b.addEventListener('click', () => {
      const key = b.dataset.clock;
      if (!CLOCK_PRESETS[key]) return;
      U.clockPreset = key;
      savePrefs();
      syncControls();
      resetClocks();
      if (U.history.length === 0) {
        updateAll();
        announce('Clock set to ' + CLOCK_PRESETS[key].label + '.');
      } else {
        renderClocks();
        updateButtons();
        announce('Clock preset saved for the next game — press N to start one.');
      }
    }));
    on('clock-pause', 'click', toggleClockPause);

    // record reset
    on('stat-reset', 'click', () => {
      U.stats = { games: 0, wins: 0, losses: 0, draws: 0, streak: 0, bestStreak: 0, puzzlesSolved: {} };
      saveStats();
      renderStats();
      if (isPuzzle()) renderPuzzlePanel();
      announce('Record cleared.');
    });

    // puzzle controls
    const select = $id('puzzle-select');
    if (select) select.addEventListener('change', () => loadPuzzle(Number(select.value) || 0));
    on('puzzle-prev', 'click', () => loadPuzzle((U.puzzle ? U.puzzle.index : 0) - 1));
    on('puzzle-next', 'click', () => loadPuzzle((U.puzzle ? U.puzzle.index : -1) + 1));
    on('puzzle-hint', 'click', () => {
      if (!isPuzzle()) { U.savedPuzzle = U.savedPuzzle || 0; setMode('puzzle'); }
      else puzzleHint();
    });

    // game actions + review navigation
    on('btn-new', 'click', () => newGame());
    on('btn-undo', 'click', undoMoveUI);
    on('btn-flip', 'click', flipBoard);
    on('btn-hint', 'click', showHint);
    on('btn-resign', 'click', resignGame);
    on('btn-draw', 'click', offerDraw);
    on('nav-first', 'click', () => setReview(0));
    on('nav-prev', 'click', () => navReview(-1));
    on('nav-next', 'click', () => navReview(1));
    on('nav-last', 'click', () => setReview(null));

    // archive
    on('btn-pgn-copy', 'click', async () => {
      const ok = await copyText(currentPgn());
      announce(ok ? 'PGN copied to the clipboard.' : 'Clipboard blocked — select the PGN box and copy it manually.');
    });
    on('btn-pgn-download', 'click', () => downloadPgn(currentPgn()));
    on('btn-pgn-load', 'click', () => importPgnText(($id('pgn-box') || {}).value || ''));
    on('btn-fen-copy', 'click', async () => {
      const ok = await copyText(toFen(U.state));
      announce(ok ? 'FEN copied to the clipboard.' : 'Clipboard blocked — select the FEN field and copy it manually.');
    });
    on('btn-fen-load', 'click', () => loadFenText(($id('fen-input') || {}).value || ''));

    // promotion dialog
    const modal = $id('promo-modal');
    if (modal) {
      modal.addEventListener('click', e => { if (e.target === modal) closePromotion(); });
      modal.querySelectorAll('.ch-promo-btn').forEach(btn => btn.addEventListener('click', () => {
        const pending = U.promo;
        if (!pending) { closePromotion(); return; }
        const move = pending.find(m => m.promo === btn.dataset.promo) || pending[0];
        closePromotion(false);
        commitMove(move);
        try { canvas.focus({ preventScroll: true }); } catch (_) {}
      }));
      const cancel = $id('promo-cancel');
      if (cancel) cancel.addEventListener('click', () => closePromotion());
      modal.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePromotion(); return; }
        if (e.key !== 'Tab') return;
        const focusables = Array.from(modal.querySelectorAll('button'));
        const idx = focusables.indexOf(document.activeElement);
        if (e.shiftKey && idx <= 0) { e.preventDefault(); focusables[focusables.length - 1].focus(); }
        else if (!e.shiftKey && idx === focusables.length - 1) { e.preventDefault(); focusables[0].focus(); }
      });
    }

    // global shortcuts
    document.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
      if (t === canvas) return; // the board handles its own keys
      const key = e.key;
      const actions = { n: () => newGame(), f: flipBoard, h: () => showHint(), u: undoMoveUI };
      const act = actions[key.toLowerCase()];
      if (act) { e.preventDefault(); act(); return; }
      if (key === 'ArrowLeft') { e.preventDefault(); navReview(-1); return; }
      if (key === 'ArrowRight') { e.preventDefault(); navReview(1); return; }
      if (key === 'Home') { e.preventDefault(); if (U.history.length) setReview(0); return; }
      if (key === 'End') { e.preventDefault(); setReview(null); return; }
      if (key === 'Escape') {
        if (U.promo) closePromotion();
        else if (isReviewing()) setReview(null);
        else if (U.selected) clearSelection();
      }
    });
  }
  function applyBoardThemeVars() {
    const theme = BOARD_THEMES[U.boardTheme] || BOARD_THEMES.bone;
    const wrap = $id('board-wrap');
    const bar = $id('eval-bar');
    if (wrap) {
      wrap.style.setProperty('--ch-sq-light', theme.light);
      wrap.style.setProperty('--ch-sq-dark', theme.dark);
    }
    if (bar) {
      bar.style.setProperty('--ch-sq-light', theme.light);
      bar.style.setProperty('--ch-sq-dark', theme.dark);
    }
  }

  /* ── Boot ─────────────────────────────────────────────────────── */
  function init() {
    canvas = $id('board2d');
    ctx = canvas ? canvas.getContext('2d') : null;
    initTheme();
    loadPrefs();
    loadStats();
    Sound.enabled = !!U.toggles.sound;
    applyBoardThemeVars();
    bindBoard();
    initTabs();
    bindControls();

    // clocks ticker
    setInterval(() => {
      if (!clockActive() || !U.clock.running || U.clock.paused) return;
      if (U.outcome && U.outcome.over) return;
      clockFlush();
      renderClocks();
    }, 200);

    syncControls();
    renderStats();

    if (U.mode === 'puzzle') {
      loadPuzzle(U.savedPuzzle || 0);
    } else {
      if (U.mode === 'cpu') U.orientation = U.humanColor;
      U.cursor = defaultCursor();
      U.allLegal = legalMoves(U.state, U.state.turn);
      U.positionKeys = [positionKey(U.state)];
      resetClocks();
      updateAll();
      updateQualityPanel();
      runAnalysis();
    }
  }

  /* Debug / test hook: read state, drive the board from the console. */
  global.FogChess = {
    version: '1.0',
    ui: () => U,
    state: () => U.state,
    fen: () => toFen(U.state),
    pgn: () => currentPgn(),
    play: uci => {
      const move = legalFromUci(U.allLegal, String(uci || '').toLowerCase());
      if (!move) return false;
      commitMove(move);
      return true;
    },
    newGame,
    loadFen: loadFenText,
    loadPuzzle,
    setMode,
    showTab,
    squareClientPoint,
    engine: ENGINE
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();


})(typeof globalThis !== 'undefined' ? globalThis : this);
