/**
 * A small, dependency-free shogi rules engine.
 *
 * Squares are indexed from 9a (0) to 1i (80). Ranks passed to the coordinate
 * helpers are 1..9. Position identity deliberately excludes the move number
 * and the path used to reach a position.
 */

export const START_SFEN =
  'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';

export const PIECE_NAMES = Object.freeze({
  P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉',
});

const KINDS = 'PLNSGBRK';
const PROMOTABLE = 'PLNSBR';
const HAND_ORDER = ['R', 'B', 'G', 'S', 'N', 'L', 'P'];
const MAX_HAND_COUNTS = { P: 18, L: 4, N: 4, S: 4, G: 4, B: 2, R: 2 };
const PROMOTED_NAMES = { P: 'と', L: '成香', N: '成桂', S: '成銀', B: '馬', R: '龍' };
const RANK_NAMES = '一二三四五六七八九';
const FILE_NAMES = '１２３４５６７８９';
const opposite = side => side === 'b' ? 'w' : 'b';
const inside = (x, y) => x >= 0 && x < 9 && y >= 0 && y < 9;
const inZone = (side, rankIndex) => side === 'b' ? rankIndex <= 2 : rankIndex >= 6;

function emptyHand() {
  return { P: 0, L: 0, N: 0, S: 0, G: 0, B: 0, R: 0, K: 0 };
}

function assertSquare(square) {
  if (!Number.isInteger(square) || square < 0 || square >= 81) {
    throw new Error('盤上の位置が不正です。');
  }
}

function assertPosition(position) {
  if (!position || !Array.isArray(position.board) || position.board.length !== 81 ||
      !['b', 'w'].includes(position.turn)) {
    throw new Error('局面データの形式が不正です。');
  }
  const kings = { b: 0, w: 0 };
  for (const piece of position.board) {
    if (piece === null) continue;
    if (!piece || !['b', 'w'].includes(piece.side) ||
        typeof piece.kind !== 'string' || piece.kind.length !== 1 || !KINDS.includes(piece.kind) ||
        typeof piece.promoted !== 'boolean' || (piece.promoted && !PROMOTABLE.includes(piece.kind))) {
      throw new Error('盤上の駒データが不正です。');
    }
    if (piece.kind === 'K' && ++kings[piece.side] > 1) {
      throw new Error('同じ側の玉が複数あります。');
    }
  }
  for (const side of ['b', 'w']) {
    const hand = position.hands?.[side];
    if (!hand || (hand.K !== undefined && hand.K !== 0)) {
      throw new Error('持ち駒データが不正です。');
    }
    for (const kind of HAND_ORDER) {
      if (!Number.isSafeInteger(hand[kind]) || hand[kind] < 0 || hand[kind] > MAX_HAND_COUNTS[kind]) {
        throw new Error('持ち駒の枚数が不正です。');
      }
    }
  }
}

export function squareFromCoord(file, rank) {
  if (!Number.isInteger(file) || file < 1 || file > 9 ||
      !Number.isInteger(rank) || rank < 1 || rank > 9) {
    throw new Error('筋と段は1〜9で指定してください。');
  }
  return (rank - 1) * 9 + 9 - file;
}

export function squareToCoord(square) {
  assertSquare(square);
  return { file: 9 - square % 9, rank: Math.floor(square / 9) + 1 };
}

/** Parse SFEN. Three fields (a position key) or the standard four are accepted. */
export function createPosition(sfen = START_SFEN) {
  if (typeof sfen !== 'string') throw new Error('SFENは文字列で指定してください。');
  const fields = sfen.trim().split(/\s+/);
  if ((fields.length !== 3 && fields.length !== 4) || !['b', 'w'].includes(fields[1]) ||
      (fields.length === 4 && (!/^[1-9]\d*$/.test(fields[3]) || !Number.isSafeInteger(Number(fields[3]))))) {
    throw new Error('SFENの形式が不正です。');
  }
  const rows = fields[0].split('/');
  if (rows.length !== 9) throw new Error('SFENの段数が不正です。');
  const board = Array(81).fill(null);
  rows.forEach((row, y) => {
    let x = 0;
    let previousWasDigit = false;
    for (let offset = 0; offset < row.length; offset++) {
      let token = row[offset];
      if (/^[1-9]$/.test(token)) {
        if (previousWasDigit) throw new Error('SFENの空きマス表記が不正です。');
        x += Number(token);
        previousWasDigit = true;
      } else {
        previousWasDigit = false;
        const promoted = token === '+';
        if (promoted) token = row[++offset];
        if (!token || !/^[PLNSGBRKplnsgbrk]$/.test(token) || x >= 9) {
          throw new Error('SFENの駒表記が不正です。');
        }
        const kind = token.toUpperCase();
        if (promoted && !PROMOTABLE.includes(kind)) throw new Error('成れない駒が成っています。');
        board[y * 9 + x++] = { kind, side: token === kind ? 'b' : 'w', promoted };
      }
      if (x > 9) throw new Error('SFENの列数が不正です。');
    }
    if (x !== 9) throw new Error('SFENの列数が不正です。');
  });

  const hands = { b: emptyHand(), w: emptyHand() };
  const seen = new Set();
  let remaining = fields[2];
  if (remaining !== '-') {
    while (remaining.length) {
      const match = /^([1-9]\d*)?([RBGSNLPrbgsnlp])/.exec(remaining);
      if (!match || seen.has(match[2])) throw new Error('SFENの持ち駒表記が不正です。');
      seen.add(match[2]);
      const kind = match[2].toUpperCase();
      const count = Number(match[1] || 1);
      if (!Number.isSafeInteger(count) || count > MAX_HAND_COUNTS[kind]) {
        throw new Error('SFENの持ち駒枚数が不正です。');
      }
      hands[match[2] === kind ? 'b' : 'w'][kind] = count;
      remaining = remaining.slice(match[0].length);
    }
  }
  const position = { board, hands, turn: fields[1] };
  assertPosition(position);
  return position;
}

export function toSFEN(position) {
  assertPosition(position);
  const rows = [];
  for (let y = 0; y < 9; y++) {
    let row = '';
    let empty = 0;
    for (let x = 0; x < 9; x++) {
      const piece = position.board[y * 9 + x];
      if (!piece) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += (piece.promoted ? '+' : '') + (piece.side === 'b' ? piece.kind : piece.kind.toLowerCase());
    }
    if (empty) row += empty;
    rows.push(row);
  }
  let hands = '';
  for (const side of ['b', 'w']) {
    for (const kind of HAND_ORDER) {
      const count = position.hands[side][kind];
      if (count) hands += (count > 1 ? count : '') + (side === 'b' ? kind : kind.toLowerCase());
    }
  }
  return `${rows.join('/')} ${position.turn} ${hands || '-'} 1`;
}

export function positionKey(position) {
  return toSFEN(position).slice(0, -2);
}

function clonePosition(position) {
  return {
    board: position.board.map(piece => piece ? { ...piece } : null),
    hands: { b: { ...position.hands.b }, w: { ...position.hands.w } },
    turn: position.turn,
  };
}

function assertMoveShape(move) {
  if (!move || typeof move !== 'object') throw new Error('指し手の形式が不正です。');
  assertSquare(move.to);
  if (move.promote !== undefined && typeof move.promote !== 'boolean') {
    throw new Error('成るかどうかは真偽値で指定してください。');
  }
  if (move.drop !== undefined) {
    if (!HAND_ORDER.includes(move.drop) || move.from !== undefined || move.promote) {
      throw new Error('駒打ちの形式が不正です。');
    }
  } else {
    assertSquare(move.from);
    if (move.from === move.to) throw new Error('同じマスへは移動できません。');
  }
}

function applyUnchecked(position, move) {
  const result = clonePosition(position);
  const side = result.turn;
  if (move.drop) {
    result.hands[side][move.drop]--;
    result.board[move.to] = { side, kind: move.drop, promoted: false };
  } else {
    const moving = result.board[move.from];
    const captured = result.board[move.to];
    if (captured) result.hands[side][captured.kind]++;
    result.board[move.to] = { ...moving, promoted: moving.promoted || Boolean(move.promote) };
    result.board[move.from] = null;
  }
  result.turn = opposite(side);
  return result;
}

/**
 * Apply a move without mutating the input. Structural errors are rejected.
 * Callers should select a move from legalMoves() to enforce movement and check
 * rules; this function intentionally does not run the legal-move search again.
 */
export function applyMove(position, move) {
  assertPosition(position);
  assertMoveShape(move);
  const side = position.turn;
  if (move.drop) {
    if (position.board[move.to] || position.hands[side][move.drop] <= 0) {
      throw new Error('この駒はこのマスへ打てません。');
    }
  } else {
    const moving = position.board[move.from];
    const captured = position.board[move.to];
    if (!moving || moving.side !== side) throw new Error('移動元の駒が不正です。');
    if (captured?.side === side) throw new Error('自分の駒は取れません。');
    if (captured?.kind === 'K') throw new Error('玉は取れません。');
    if (move.promote && (moving.promoted || !PROMOTABLE.includes(moving.kind) ||
        (!inZone(side, Math.floor(move.from / 9)) && !inZone(side, Math.floor(move.to / 9))))) {
      throw new Error('この駒はこの手では成れません。');
    }
  }
  return applyUnchecked(position, move);
}

function pathIsClear(position, from, to) {
  const x = from % 9;
  const y = Math.floor(from / 9);
  const tx = to % 9;
  const ty = Math.floor(to / 9);
  const dx = Math.sign(tx - x);
  const dy = Math.sign(ty - y);
  for (let px = x + dx, py = y + dy; px !== tx || py !== ty; px += dx, py += dy) {
    if (!inside(px, py) || position.board[py * 9 + px]) return false;
  }
  return true;
}

function attacksSquare(position, from, to) {
  const piece = position.board[from];
  if (!piece || from === to) return false;
  const dx = to % 9 - from % 9;
  const dy = (Math.floor(to / 9) - Math.floor(from / 9)) * (piece.side === 'b' ? 1 : -1);
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const gold = (dy === -1 && ax <= 1) || (dy === 0 && ax === 1) || (dy === 1 && dx === 0);
  if (piece.promoted && 'PLNS'.includes(piece.kind)) return gold;
  switch (piece.kind) {
    case 'P': return dx === 0 && dy === -1;
    case 'L': return dx === 0 && dy < 0 && pathIsClear(position, from, to);
    case 'N': return ax === 1 && dy === -2;
    case 'S': return (dy === -1 && ax <= 1) || (dy === 1 && ax === 1);
    case 'G': return gold;
    case 'K': return ax <= 1 && ay <= 1;
    case 'B': return (ax === ay && pathIsClear(position, from, to)) || (piece.promoted && ax + ay === 1);
    case 'R': return ((dx === 0 || dy === 0) && pathIsClear(position, from, to)) || (piece.promoted && ax === 1 && ay === 1);
    default: return false;
  }
}

function isCheckUnchecked(position, side) {
  const king = position.board.findIndex(piece => piece?.side === side && piece.kind === 'K');
  // Incomplete diagrams can be parsed, but a side without its king cannot move.
  if (king < 0) return true;
  const enemy = opposite(side);
  for (let square = 0; square < 81; square++) {
    if (position.board[square]?.side === enemy && attacksSquare(position, square, king)) return true;
  }
  return false;
}

export function isCheck(position, side = position.turn) {
  assertPosition(position);
  if (!['b', 'w'].includes(side)) throw new Error('先後の指定が不正です。');
  return isCheckUnchecked(position, side);
}

function hasDeadEnd(kind, side, rankIndex) {
  const distance = side === 'b' ? rankIndex : 8 - rankIndex;
  return ((kind === 'P' || kind === 'L') && distance === 0) || (kind === 'N' && distance <= 1);
}

function* pseudoMoves(position) {
  const side = position.turn;
  for (let from = 0; from < 81; from++) {
    const piece = position.board[from];
    if (!piece || piece.side !== side) continue;
    for (let to = 0; to < 81; to++) {
      const target = position.board[to];
      if (target?.side === side || target?.kind === 'K' || !attacksSquare(position, from, to)) continue;
      const rank = Math.floor(to / 9);
      const canPromote = !piece.promoted && PROMOTABLE.includes(piece.kind) &&
        (inZone(side, Math.floor(from / 9)) || inZone(side, rank));
      if (piece.promoted || !hasDeadEnd(piece.kind, side, rank)) yield { from, to };
      if (canPromote) yield { from, to, promote: true };
    }
  }
  const pawnFiles = new Set();
  position.board.forEach((piece, square) => {
    if (piece?.side === side && piece.kind === 'P' && !piece.promoted) pawnFiles.add(square % 9);
  });
  for (const kind of HAND_ORDER) {
    if (!position.hands[side][kind]) continue;
    for (let to = 0; to < 81; to++) {
      if (position.board[to] || hasDeadEnd(kind, side, Math.floor(to / 9)) ||
          (kind === 'P' && pawnFiles.has(to % 9))) continue;
      yield { drop: kind, to };
    }
  }
}

function* legalMoveIterator(position, checkPawnDropMate) {
  const side = position.turn;
  for (const move of pseudoMoves(position)) {
    const after = applyUnchecked(position, move);
    if (isCheckUnchecked(after, side)) continue;
    if (checkPawnDropMate && move.drop === 'P') {
      const king = after.board.findIndex(piece => piece?.side === after.turn && piece.kind === 'K');
      if (king >= 0 && attacksSquare(after, move.to, king)) {
        // An adjacent pawn check cannot be blocked by a drop. Therefore a legal
        // reply cannot itself be a checking pawn drop, and disabling this one
        // rule for the reply search is exact and prevents recursive mate tests.
        if (legalMoveIterator(after, false).next().done) continue;
      }
    }
    yield move;
  }
}

/** All legal moves, including the prohibition on mating with a dropped pawn. */
export function legalMoves(position) {
  assertPosition(position);
  return [...legalMoveIterator(position, true)];
}

export function parseUSI(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const drop = /^([PLNSGBR])\*([1-9])([a-i])$/.exec(text);
  if (drop) return { drop: drop[1], to: squareFromCoord(Number(drop[2]), drop[3].charCodeAt(0) - 96) };
  const move = /^([1-9])([a-i])([1-9])([a-i])(\+?)$/.exec(text);
  if (!move) return null;
  const from = squareFromCoord(Number(move[1]), move[2].charCodeAt(0) - 96);
  const to = squareFromCoord(Number(move[3]), move[4].charCodeAt(0) - 96);
  if (from === to) return null;
  return move[5] ? { from, to, promote: true } : { from, to };
}

function squareUSI(square) {
  const { file, rank } = squareToCoord(square);
  return `${file}${String.fromCharCode(96 + rank)}`;
}

export function moveUSI(move) {
  assertMoveShape(move);
  return move.drop ? `${move.drop}*${squareUSI(move.to)}` :
    `${squareUSI(move.from)}${squareUSI(move.to)}${move.promote ? '+' : ''}`;
}

function disambiguation(position, move, piece) {
  const sources = [...new Set(legalMoves(position).filter(candidate => {
    if (candidate.drop || candidate.to !== move.to) return false;
    const other = position.board[candidate.from];
    return other?.side === piece.side && other.kind === piece.kind && other.promoted === piece.promoted;
  }).map(candidate => candidate.from))];
  if (sources.length < 2) return '';

  const perspective = piece.side === 'b' ? 1 : -1;
  const across = square => square % 9 * perspective;
  const left = Math.min(...sources.map(across));
  const right = Math.max(...sources.map(across));
  const vertical = square => {
    const delta = (Math.floor(move.to / 9) - Math.floor(square / 9)) * -perspective;
    return delta > 0 ? '上' : delta < 0 ? '引' : '寄';
  };
  const horizontal = square => {
    if (left === right) return '';
    if (square % 9 === move.to % 9 && vertical(square) === '上') return '直';
    return across(square) === right ? '右' : across(square) === left ? '左' : '';
  };
  const unique = (get, value) => value && sources.filter(square => get(square) === value).length === 1;
  const h = horizontal(move.from);
  const v = vertical(move.from);
  if (unique(horizontal, h)) return h;
  if (unique(vertical, v)) return v;
  const combined = square => horizontal(square) + vertical(square);
  if (unique(combined, h + v)) return h + v;
  const origin = squareToCoord(move.from);
  return `${h}${v}(${FILE_NAMES[origin.file - 1]}${RANK_NAMES[origin.rank - 1]})`;
}

/** Japanese move notation, including side, promotion and necessary qualifiers. */
export function formatMove(position, move, previousTo = null) {
  assertPosition(position);
  assertMoveShape(move);
  const { file, rank } = squareToCoord(move.to);
  const destination = previousTo === move.to ? '同' : `${FILE_NAMES[file - 1]}${RANK_NAMES[rank - 1]}`;
  const side = position.turn === 'b' ? '▲' : '△';
  if (move.drop) return `${side}${destination}${PIECE_NAMES[move.drop]}打`;
  const piece = position.board[move.from];
  if (!piece || piece.side !== position.turn) throw new Error('移動元の駒が不正です。');
  const name = piece.promoted ? PROMOTED_NAMES[piece.kind] : PIECE_NAMES[piece.kind];
  const suffix = move.promote ? '成' : (!piece.promoted && PROMOTABLE.includes(piece.kind) &&
    (inZone(piece.side, Math.floor(move.from / 9)) || inZone(piece.side, Math.floor(move.to / 9)))) ? '不成' : '';
  return `${side}${destination}${name}${disambiguation(position, move, piece)}${suffix}`;
}
