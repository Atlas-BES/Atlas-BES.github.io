/* ══════════════════════════════════════════════════════════════════
   THE SEQUENCE OF 64 SQUARES — curated trials for the Fog Board.
   Every FEN is played out in `moves` as UCI (from square + to square
   + promotion piece). Odd indices are the solver's moves, even
   indices are the book reply. `tests/chess-selftest.mjs` replays each
   line through the move generator and checks the claim in `goal`.
   ══════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  const PUZZLES = [
    {
      id: 'eighth-rank',
      title: 'The Eighth Rank',
      theme: 'back-rank',
      goal: 'mate',
      mateIn: 1,
      side: 'w',
      fen: '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1',
      moves: ['a1a8'],
      verdict: 'Checkmate',
      hint: 'A rook loves an empty rank. Yours has one waiting on the eighth.',
      summary: 'The king hides behind three pawns. The eighth rank is a corridor with no doors.'
    },
    {
      id: 'scholars-thread',
      title: "Scholar's Thread",
      theme: 'mate in 1',
      goal: 'mate',
      mateIn: 1,
      side: 'w',
      fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
      moves: ['h5f7'],
      verdict: 'Checkmate',
      hint: 'Two pieces already point at the same square. Only one of them has to be brave.',
      summary: 'The oldest trap in the book. The bishop on c4 and the queen on h5 both lean on f7.'
    },
    {
      id: 'bridge-of-d8',
      title: 'The Bridge at d8',
      theme: 'mate in 2',
      goal: 'mate',
      mateIn: 2,
      side: 'w',
      fen: '3r2k1/5ppp/1q6/8/8/8/3Q1PPP/3R2K1 w - - 0 1',
      moves: ['d2d8', 'b6d8', 'd1d8'],
      verdict: 'Checkmate',
      hint: 'Trade the queen first. The rook on the other end of the file finishes the sentence.',
      summary: 'Two heavy pieces on one file. The first sacrifice clears the bridge; the second crosses it.'
    },
    {
      id: 'crown-through-c8',
      title: 'Crown Through c8',
      theme: 'promotion',
      goal: 'mate',
      mateIn: 2,
      side: 'w',
      fen: 'r1r3k1/1P3ppp/8/8/8/8/8/2R3K1 w - - 0 1',
      moves: ['c1c8', 'a8c8', 'b7c8q'],
      verdict: 'Checkmate',
      hint: 'Give up the rook so the pawn may be crowned on the same square.',
      summary: 'A pawn on the seventh rank is a promise. The rook clears the altar and the pawn arrives as a queen.'
    },
    {
      id: 'coronation',
      title: 'Coronation',
      theme: 'promotion',
      goal: 'mate',
      mateIn: 1,
      side: 'w',
      fen: '7k/5P1p/8/8/8/8/8/7K w - - 0 1',
      moves: ['f7f8q'],
      verdict: 'Checkmate',
      hint: 'Walk the pawn home. The promotion itself is the check.',
      summary: 'The king on h8 is boxed in by his own pawn. Step forward and let the new queen speak.'
    },
    {
      id: 'anastasias-lamp',
      title: 'The Lamp on h5',
      theme: 'back-rank',
      goal: 'mate',
      mateIn: 1,
      side: 'w',
      fen: '8/4N1pk/p4p2/R7/8/8/8/6K1 w - - 0 1',
      moves: ['a5h5'],
      verdict: 'Checkmate',
      hint: 'The knight owns g6 and g8. Only the h-file is missing.',
      summary: "The knight on e7 guards both escape lamps — bring the rook across and the h-file seals the room."
    },
    {
      id: 'smothered-choir',
      title: 'The Smothered Choir',
      theme: 'smothered mate',
      goal: 'mate',
      mateIn: 2,
      side: 'w',
      fen: '5r1k/6pp/7N/8/8/1Q6/8/6K1 w - - 0 1',
      moves: ['b3g8', 'f8g8', 'h6f7'],
      verdict: 'Checkmate',
      hint: 'Offer the queen on g8. The knight on h6 defends that square — and then finds f7.',
      summary: 'A king crowded by his own family. Sacrifice the queen so the rook must sit on g8, then the knight sings.'
    },
    {
      id: 'pawns-fork',
      title: 'The Small Fork',
      theme: 'fork',
      goal: 'material',
      gain: 300,
      side: 'w',
      fen: '6k1/pp3ppp/2q1r3/8/2PP3Q/7P/5PP1/R5K1 w - - 0 1',
      moves: ['d4d5', 'c6b6', 'd5e6', 'f7e6'],
      verdict: 'Wins the exchange',
      hint: 'A pawn on the fifth rank can touch two homes at once. Push it and see which pieces flinch.',
      summary: 'Squares do not care about rank or file — they only care about love. This pawn is a nozzle for both a queen and a rook.'
    },
    {
      id: 'royal-fork',
      title: 'The Royal Fork',
      theme: 'fork',
      goal: 'material',
      gain: 600,
      side: 'w',
      fen: '2q3k1/5ppp/8/3N4/8/8/5PPP/R5K1 w - - 0 1',
      moves: ['d5e7', 'g8f8', 'e7c8'],
      verdict: 'Wins the queen',
      hint: 'A knight on the sixth rank can touch a king and a queen in the same breath.',
      summary: 'The king and queen sit two files apart. One jump and the knight is a bridge with two exits.'
    },
    {
      id: 'pinned-bishop',
      title: 'Nailed to the Queen',
      theme: 'pin',
      goal: 'material',
      gain: 200,
      side: 'w',
      fen: '3q2k1/5ppp/p4n2/4P1B1/8/8/5PPP/4Q1K1 w - - 0 1',
      moves: ['e5f6', 'g7f6'],
      verdict: 'Wins a knight for a pawn',
      hint: 'The knight on f6 is the only thing between your bishop and a queen. Take it with the cheaper piece.',
      summary: 'The bishop on g5 stares straight at d8 along a thread. The knight on f6 is the knot in that thread — and a pawn is enough to cut it.'
    },
    {
      id: 'the-hanged-queen',
      title: 'The Hanged Queen',
      theme: 'stalemate',
      goal: 'draw',
      side: 'w',
      fen: '1q4k1/5p2/8/2b5/7Q/8/1r6/7K w - - 0 1',
      moves: ['h4h8', 'g8h8'],
      verdict: 'Draw by stalemate',
      hint: 'You are a lone queen against a queen, a rook and a bishop. The only draw is to give the queen and leave your own king with no moves.',
      summary: 'A lone queen against a queen, a rook and a bishop. Offer her on h8: after the king takes, the king on h1 has three squares and all of them are poisoned.'
    },
    {
      id: 'outflank',
      title: 'The Outflanking King',
      theme: 'endgame',
      goal: 'win',
      gain: 400,
      side: 'w',
      fen: '1k6/8/1K6/1P6/8/8/8/8 w - - 0 1',
      moves: ['b6a6', 'b8c7', 'b5b6', 'c7c8', 'a6a7'],
      verdict: 'Queens the pawn',
      hint: 'Sitting in front of the pawn is not enough. Step to the side — a6 — so the pawn can advance with check.',
      summary: 'King and pawn against king, the purest argument in chess. The king that steps aside lets the pawn speak.'
    }
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = PUZZLES;
  else root.CHESS_PUZZLES = PUZZLES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
