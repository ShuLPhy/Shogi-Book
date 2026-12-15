import test from 'node:test';
import assert from 'node:assert/strict';
import {
  START_SFEN, PIECE_NAMES, createPosition, toSFEN, positionKey, legalMoves,
  applyMove, parseUSI, moveUSI, formatMove, isCheck, squareFromCoord, squareToCoord,
} from '../dist/js/engine.js';

const at = (file, rank) => squareFromCoord(file, rank);
const piece = (side, kind, file, rank, promoted = false) => ({ side, kind, file, rank, promoted });

function diagram(pieces, { turn = 'b', black = {}, white = {} } = {}) {
  const position = createPosition();
  position.board.fill(null);
  for (const entry of pieces) {
    const { side, kind, file, rank, promoted = false } = entry;
    const square = at(file, rank);
    assert.equal(position.board[square], null, 'fixture pieces must not overlap');
    position.board[square] = { side, kind, promoted };
  }
  Object.assign(position.hands.b, black);
  Object.assign(position.hands.w, white);
  position.turn = turn;
  return position;
}

const kings = () => [piece('b', 'K', 9, 9), piece('w', 'K', 1, 1)];
const moves = position => new Set(legalMoves(position).map(moveUSI));

function play(sequence, initial = createPosition()) {
  return sequence.reduce((position, usi) => {
    const move = legalMoves(position).find(candidate => moveUSI(candidate) === usi);
    assert.ok(move, `expected legal move ${usi}`);
    return applyMove(position, move);
  }, initial);
}

test('the initial position has 30 legal moves and survives SFEN round trips', () => {
  const position = createPosition();
  assert.equal(toSFEN(position), START_SFEN);
  assert.equal(legalMoves(position).length, 30);
  assert.equal(isCheck(position, 'b'), false);
  assert.equal(isCheck(position, 'w'), false);
  assert.equal(PIECE_NAMES.P, '歩');
  let replies = 0;
  for (const move of legalMoves(position)) replies += legalMoves(applyMove(position, move)).length;
  assert.equal(replies, 900);
});

test('coordinate and USI conversion are reversible', () => {
  for (let square = 0; square < 81; square++) {
    const { file, rank } = squareToCoord(square);
    assert.equal(squareFromCoord(file, rank), square);
  }
  for (const usi of ['7g7f', '2b3c+', 'P*5e', 'R*1a']) assert.equal(moveUSI(parseUSI(usi)), usi);
  for (const invalid of ['', '7g7g', '0a1b', '7z7f', 'K*5e', 'p*5e', 'P*5e+', 'resign', null, 12]) {
    assert.equal(parseUSI(invalid), null);
  }
  assert.throws(() => squareFromCoord(0, 1));
  assert.throws(() => squareToCoord(81));
  assert.throws(() => moveUSI({ from: 1, to: 1 }));
});

test('transposed move orders share one key, while side, hands and promotion matter', () => {
  const a = play(['7g7f', '3c3d', '2g2f', '8c8d']);
  const b = play(['2g2f', '8c8d', '7g7f', '3c3d']);
  assert.equal(positionKey(a), positionKey(b));
  assert.equal(positionKey(createPosition(START_SFEN.replace(/1$/, '99'))), positionKey(createPosition()));
  assert.equal(positionKey(createPosition(positionKey(a))), positionKey(a));
  const changed = structuredClone(a);
  changed.turn = 'w';
  assert.notEqual(positionKey(changed), positionKey(a));
  changed.turn = 'b';
  changed.hands.b.P = 1;
  assert.notEqual(positionKey(changed), positionKey(a));
  changed.hands.b.P = 0;
  changed.board[at(7, 6)].promoted = true;
  assert.notEqual(positionKey(changed), positionKey(a));
});

test('SFEN canonicalizes hand order and validates malformed input', () => {
  const position = createPosition('4k4/9/9/9/9/9/9/9/4K4 w 3P2Rnb 42');
  assert.equal(toSFEN(position), '4k4/9/9/9/9/9/9/9/4K4 w 2R3Pbn 1');
  const malformed = [
    '', '9/9 b - 1', '9/9/9/9/9/9/9/9/8 b - 1',
    '9/9/9/9/9/9/9/9/45 b - 1', '9/9/9/9/9/9/9/9/0K8 b - 1',
    '9/9/9/9/9/9/9/9/+G8 b - 1', '9/9/9/9/9/9/9/9/+9 b - 1',
    '9/9/9/9/9/9/9/9/++P8 b - 1', '9/9/9/9/9/9/9/9/4X4 b - 1',
    '9/9/9/9/9/9/9/9/9 x - 1', '9/9/9/9/9/9/9/9/9 b K 1',
    '9/9/9/9/9/9/9/9/9 b PP 1', '9/9/9/9/9/9/9/9/9 b 0P 1',
    '9/9/9/9/9/9/9/9/9 b 01P 1', '9/9/9/9/9/9/9/9/9 b 99P 1',
    '9/9/9/9/9/9/9/9/9 b - 0', '9/9/9/9/9/9/9/9/9 b - 1 extra',
    '9/9/9/9/9/9/9/9/KK7 b - 1',
  ];
  for (const invalid of malformed) assert.throws(() => createPosition(invalid), invalid);
});

test('moving and capturing promoted pieces are pure and return base pieces to hand', () => {
  const position = diagram([...kings(), piece('b', 'R', 5, 5), piece('w', 'P', 5, 4, true)]);
  const before = structuredClone(position);
  const after = applyMove(position, parseUSI('5e5d'));
  assert.deepEqual(position, before);
  assert.equal(after.board[at(5, 5)], null);
  assert.deepEqual(after.board[at(5, 4)], { side: 'b', kind: 'R', promoted: false });
  assert.equal(after.hands.b.P, 1);
  assert.equal(after.turn, 'w');
  assert.notEqual(after.hands.b, position.hands.b);
  assert.notEqual(after.board[at(9, 9)], position.board[at(9, 9)]);
});

test('pins, checks and opposing kings exclude unsafe moves', () => {
  const position = diagram([
    piece('b', 'K', 5, 9), piece('w', 'K', 1, 1), piece('w', 'R', 5, 1), piece('b', 'G', 5, 8),
  ]);
  assert.equal(isCheck(position), false);
  assert.equal(moves(position).has('5h4h'), false);
  assert.equal(moves(position).has('5h5g'), true);
  assert.equal(isCheck(applyMove(position, parseUSI('5h4h')), 'b'), true);
  position.board[at(5, 8)] = null;
  assert.equal(isCheck(position), true);
  for (const move of legalMoves(position)) assert.equal(isCheck(applyMove(position, move), 'b'), false);
  const nearKings = diagram([piece('b', 'K', 5, 9), piece('w', 'K', 5, 7)]);
  assert.equal(moves(nearKings).has('5i5h'), false);
  const kingTarget = diagram([...kings(), piece('b', 'R', 1, 2)]);
  assert.equal(moves(kingTarget).has('1b1a'), false);
  assert.throws(() => applyMove(kingTarget, parseUSI('1b1a')));
});

test('optional promotion, compulsory promotion and leaving the promotion zone', () => {
  let position = diagram([...kings(), piece('b', 'P', 5, 4)]);
  assert.equal(moves(position).has('5d5c'), true);
  assert.equal(moves(position).has('5d5c+'), true);
  position = diagram([...kings(), piece('b', 'P', 5, 2)]);
  assert.equal(moves(position).has('5b5a'), false);
  assert.equal(moves(position).has('5b5a+'), true);
  position = diagram([...kings(), piece('b', 'N', 5, 4)]);
  assert.equal(moves(position).has('5d4b'), false);
  assert.equal(moves(position).has('5d4b+'), true);
  position = diagram([...kings(), piece('b', 'S', 5, 3)]);
  assert.equal(moves(position).has('5c4d'), true);
  assert.equal(moves(position).has('5c4d+'), true);
  position = diagram([...kings(), piece('w', 'P', 5, 8)], { turn: 'w' });
  assert.equal(moves(position).has('5h5i'), false);
  assert.equal(moves(position).has('5h5i+'), true);
});

test('promoted minors move like gold, and horse and dragon gain king steps', () => {
  const promotedPawn = diagram([...kings(), piece('b', 'P', 5, 5, true)]);
  assert.equal(moves(promotedPawn).has('5e4e'), true);
  assert.equal(moves(promotedPawn).has('5e4f'), false);
  assert.equal(moves(promotedPawn).has('5e5f'), true);
  const horse = diagram([...kings(), piece('b', 'B', 5, 5, true)]);
  assert.equal(moves(horse).has('5e5d'), true);
  assert.equal(moves(horse).has('5e5c'), false);
  assert.equal(moves(horse).has('5e3c'), true);
  const dragon = diagram([...kings(), piece('b', 'R', 5, 5, true)]);
  assert.equal(moves(dragon).has('5e4d'), true);
  assert.equal(moves(dragon).has('5e3c'), false);
  assert.equal(moves(dragon).has('5e5b'), true);
});

test('drops enforce nifu, dead ranks, ownership and empty destinations', () => {
  const position = diagram([...kings(), piece('b', 'P', 7, 6)], { black: { P: 1, L: 1, N: 1 } });
  const set = moves(position);
  assert.equal(set.has('P*7e'), false);
  assert.equal(set.has('P*6e'), true);
  assert.equal(set.has('P*5a'), false);
  assert.equal(set.has('L*5a'), false);
  assert.equal(set.has('N*5a'), false);
  assert.equal(set.has('N*5b'), false);
  assert.equal(set.has('N*5c'), true);
  position.board[at(7, 6)].promoted = true;
  assert.equal(moves(position).has('P*7e'), true);
  const after = applyMove(position, parseUSI('P*5e'));
  assert.equal(position.hands.b.P, 1);
  assert.equal(after.hands.b.P, 0);
  assert.deepEqual(after.board[at(5, 5)], { side: 'b', kind: 'P', promoted: false });
  assert.throws(() => applyMove(position, parseUSI('P*7f')));
  assert.throws(() => applyMove(position, parseUSI('R*5e')));
  assert.throws(() => applyMove(position, { from: at(7, 6), to: at(5, 5), drop: 'P' }));
  assert.throws(() => applyMove(position, { to: at(5, 5), drop: 'K' }));
});

function pawnMateDiagram(extra = []) {
  return diagram([
    piece('b', 'K', 9, 9), piece('w', 'K', 5, 1),
    piece('b', 'R', 4, 3), piece('b', 'R', 6, 3), piece('b', 'G', 5, 3), ...extra,
  ], { black: { P: 1 } });
}

test('a mating pawn drop is forbidden, while an escape or capture makes it legal', () => {
  const mate = pawnMateDiagram();
  assert.equal(isCheck(mate, 'w'), false);
  assert.equal(moves(mate).has('P*5b'), false);
  const after = applyMove(mate, parseUSI('P*5b'));
  assert.equal(isCheck(after), true);
  assert.equal(legalMoves(after).length, 0);

  const kingCapture = pawnMateDiagram();
  kingCapture.board[at(5, 3)] = null;
  assert.equal(moves(kingCapture).has('P*5b'), true);
  const escape = pawnMateDiagram();
  escape.board[at(4, 3)] = null;
  assert.equal(moves(escape).has('P*5b'), true);
  const pieceCapture = pawnMateDiagram([piece('w', 'G', 4, 1)]);
  assert.equal(moves(pieceCapture).has('P*5b'), true);
});

test('pawn-drop mate prohibition also works for white and does not prohibit moving a pawn', () => {
  const original = pawnMateDiagram();
  const reflected = {
    board: original.board.toReversed().map(p => p ? { ...p, side: p.side === 'b' ? 'w' : 'b' } : null),
    hands: { b: { ...original.hands.w }, w: { ...original.hands.b } }, turn: 'w',
  };
  assert.equal(moves(reflected).has('P*5h'), false);
  const movingPawnMate = diagram([
    piece('b', 'K', 9, 9), piece('w', 'K', 5, 1), piece('b', 'L', 4, 2),
    piece('b', 'L', 6, 2), piece('b', 'S', 4, 3), piece('b', 'N', 5, 4), piece('b', 'P', 5, 3),
  ]);
  assert.equal(isCheck(movingPawnMate, 'w'), false);
  assert.equal(moves(movingPawnMate).has('5c5b'), true);
  const after = applyMove(movingPawnMate, parseUSI('5c5b'));
  assert.equal(isCheck(after), true);
  assert.equal(legalMoves(after).length, 0);
});

test('Japanese notation handles side, same square, promotion and drops', () => {
  assert.equal(formatMove(createPosition(), parseUSI('7g7f')), '▲７六歩');
  const after = play(['7g7f']);
  assert.equal(formatMove(after, parseUSI('3c3d')), '△３四歩');
  let position = diagram([...kings(), piece('b', 'P', 5, 4)]);
  assert.equal(formatMove(position, parseUSI('5d5c+')), '▲５三歩成');
  assert.equal(formatMove(position, parseUSI('5d5c')), '▲５三歩不成');
  assert.equal(formatMove(position, parseUSI('5d5c+'), at(5, 3)), '▲同歩成');
  position = diagram(kings(), { black: { S: 1 } });
  assert.equal(formatMove(position, parseUSI('S*5e')), '▲５五銀打');
});

test('Japanese notation disambiguates left, right, straight and vertical moves', () => {
  let position = diagram([...kings(), piece('b', 'G', 4, 8), piece('b', 'G', 6, 8)]);
  assert.equal(formatMove(position, parseUSI('4h5g')), '▲５七金右');
  assert.equal(formatMove(position, parseUSI('6h5g')), '▲５七金左');
  position.board[at(5, 8)] = { side: 'b', kind: 'G', promoted: false };
  assert.equal(formatMove(position, parseUSI('5h5g')), '▲５七金直');
  position = diagram([...kings(), piece('b', 'G', 5, 6), piece('b', 'G', 5, 8)]);
  assert.equal(formatMove(position, parseUSI('5h5g')), '▲５七金上');
  assert.equal(formatMove(position, parseUSI('5f5g')), '▲５七金引');
  position = diagram([...kings(), piece('w', 'G', 4, 2), piece('w', 'G', 6, 2)], { turn: 'w' });
  assert.equal(formatMove(position, parseUSI('4b5c')), '△５三金左');
  assert.equal(formatMove(position, parseUSI('6b5c')), '△５三金右');
});

test('public operations reject invalid structures without mutating valid inputs', () => {
  const position = createPosition();
  assert.throws(() => applyMove(position, parseUSI('3c3d')));
  assert.throws(() => applyMove(position, parseUSI('7g6g')));
  assert.throws(() => applyMove(position, parseUSI('7g7f+')));
  assert.throws(() => applyMove(position, { from: 100, to: 1 }));
  assert.throws(() => applyMove(position, { from: at(7, 7), to: at(7, 6), promote: 'yes' }));
  const invalid = structuredClone(position);
  invalid.hands.b.P = -1;
  assert.throws(() => legalMoves(invalid));
  assert.equal(toSFEN(position), START_SFEN);
});
