/* KIF / KIFU interchange. No external libraries or network access are used. */
import {
  START_SFEN, createPosition, toSFEN, positionKey, legalMoves,
  applyMove, parseUSI, moveUSI, squareFromCoord, squareToCoord,
} from './engine.js';
import { emptyLibrary, createBook, addMove, setNodeMeta } from './model.js';

const RANKS = '一二三四五六七八九';
const FILES = '１２３４５６７８９';
const BASE_NAMES = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉' };
const PROMOTED_NAMES = { P: 'と', L: '成香', N: '成桂', S: '成銀', B: '馬', R: '龍' };
const BOARD_PROMOTED = { P: 'と', L: '杏', N: '圭', S: '全', B: '馬', R: '龍' };
const PIECES = {
  成銀: ['S', true], 成桂: ['N', true], 成香: ['L', true], 成歩: ['P', true],
  歩兵: ['P', false], 香車: ['L', false], 桂馬: ['N', false], 飛車: ['R', false],
  竜王: ['R', true], 龍王: ['R', true], 王将: ['K', false], 玉将: ['K', false],
  歩: ['P', false], 香: ['L', false], 桂: ['N', false], 銀: ['S', false],
  金: ['G', false], 角: ['B', false], 飛: ['R', false], 玉: ['K', false], 王: ['K', false],
  と: ['P', true], 杏: ['L', true], 圭: ['N', true], 全: ['S', true],
  馬: ['B', true], 龍: ['R', true], 竜: ['R', true],
};
const PIECE_TOKENS = Object.keys(PIECES).sort((a, b) => b.length - a.length);
const TERMINALS = ['反則勝ち', '反則負け', '入玉勝ち', '切れ負け', '時間切れ', '持将棋', '千日手', '不戦勝', '不戦敗', '中断', '投了', '詰み', '不詰'];
const MAX_TEXT_LENGTH = 20 * 1024 * 1024;
const MAX_MOVES = 100000;
const HANDICAPS = {
  平手: [], 香落ち: [[1, 1]], 右香落ち: [[9, 1]],
  角落ち: [[2, 2]], 飛車落ち: [[8, 2]], 飛香落ち: [[8, 2], [1, 1]],
  二枚落ち: [[8, 2], [2, 2]],
  三枚落ち: [[8, 2], [2, 2], [1, 1]],
  四枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1]],
  五枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1], [8, 1]],
  左五枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1], [2, 1]],
  六枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1], [8, 1], [2, 1]],
  左七枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1], [8, 1], [2, 1], [3, 1]],
  右七枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1], [8, 1], [2, 1], [7, 1]],
  八枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1], [8, 1], [2, 1], [3, 1], [7, 1]],
  十枚落ち: [[8, 2], [2, 2], [1, 1], [9, 1], [8, 1], [2, 1], [3, 1], [7, 1], [4, 1], [6, 1]],
};

const asciiDigits = value => String(value).replace(/[０-９]/g, c => String(c.charCodeAt(0) - 0xff10));
const cleanLine = value => asciiDigits(value).replace(/（/g, '(').replace(/）/g, ')');
const fail = (line, message) => { throw new Error(`KIF ${line}行目：${message}`); };

/** Decode UTF-8 (including BOM) or Shift_JIS / Windows-31J without replacing invalid bytes. */
export function decodeKif(input) {
  let bytes;
  if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else throw new TypeError('KIFの読み込みにはファイルのバイト列が必要です。');
  if (bytes.byteLength > MAX_TEXT_LENGTH) throw new Error('KIFファイルは20 MB以下にしてください。');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch {
    try { text = new TextDecoder('shift_jis', { fatal: true }).decode(bytes); }
    catch { throw new Error('文字コードを読み取れません。UTF-8 (.kifu) または Shift_JIS (.kif) で保存してください。'); }
  }
  if (text.includes('\0')) throw new Error('KIFテキストに不正な文字が含まれています。UTF-8またはShift_JISで保存してください。');
  return text.replace(/^\uFEFF/, '').replace(/\x1a\s*$/, '');
}

let shiftJisMap;
function getShiftJisMap() {
  if (shiftJisMap) return shiftJisMap;
  const map = new Map();
  for (let i = 0; i < 128; i++) map.set(String.fromCharCode(i), [i]);
  const decoder = new TextDecoder('shift_jis', { fatal: true });
  const add = bytes => {
    try {
      const char = decoder.decode(new Uint8Array(bytes));
      if (Array.from(char).length === 1 && !map.has(char)) map.set(char, bytes);
    } catch { /* Unassigned code points are not representable. */ }
  };
  for (let i = 0xa1; i <= 0xdf; i++) add([i]);
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    if (lead > 0x9f && lead < 0xe0) continue;
    for (let trail = 0x40; trail <= 0xfc; trail++) if (trail !== 0x7f) add([lead, trail]);
  }
  shiftJisMap = map;
  return map;
}

/** .kif uses Shift_JIS; .kifu uses UTF-8. Unrepresentable characters are never silently replaced. */
export function encodeKif(text, encoding = 'shift_jis') {
  const normalized = String(encoding).toLowerCase().replace(/-/g, '_');
  if (normalized === 'utf_8' || normalized === 'utf8') return new TextEncoder().encode(String(text));
  if (!['shift_jis', 'shiftjis', 'sjis', 'cp932', 'windows_31j'].includes(normalized)) {
    throw new Error('書き出し文字コードはShift_JISまたはUTF-8を選んでください。');
  }
  const map = getShiftJisMap();
  const bytes = [];
  const missing = new Set();
  for (const char of String(text)) {
    const encoded = map.get(char);
    if (!encoded) { missing.add(char); continue; }
    bytes.push(...encoded);
  }
  if (missing.size) {
    const sample = [...missing].slice(0, 4).join(' ');
    throw new Error(`「${sample}」はShift_JISで保存できません。文字を残すには「KIF UTF-8 (.kifu)」を選んでください。`);
  }
  return new Uint8Array(bytes);
}

function handicapPosition(name) {
  if (!Object.hasOwn(HANDICAPS, name)) throw new Error(`未対応の手合割「${name}」です。開始局面の盤面図を含めて保存してください。`);
  const pos = createPosition(START_SFEN);
  for (const [file, rank] of HANDICAPS[name]) pos.board[squareFromCoord(file, rank)] = null;
  pos.turn = name === '平手' ? 'b' : 'w';
  return pos;
}

function readNumber(value) {
  const text = asciiDigits(value);
  if (/^\d+$/.test(text)) return Number(text);
  if (!text) return 1;
  const digit = char => '〇一二三四五六七八九'.indexOf(char);
  if (text === '零') return 0;
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(text)) {
    const [tens, units] = text.split('十');
    return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0);
  }
  if (/^[一二三四五六七八九]$/.test(text)) return digit(text);
  return NaN;
}

function readHand(value, line) {
  const hand = { P: 0, L: 0, N: 0, S: 0, G: 0, B: 0, R: 0, K: 0 };
  let text = asciiDigits(value).replace(/[\s　]/g, '');
  if (!text || /^(なし|無し|無|－|-)$/.test(text)) return hand;
  while (text) {
    const match = /^(飛|角|金|銀|桂|香|歩)([0-9〇零一二三四五六七八九十]*)/.exec(text);
    if (!match) fail(line, '持ち駒の表記を読み取れません。');
    const count = readNumber(match[2]);
    if (!Number.isInteger(count) || count < 1 || count > 99) fail(line, '持ち駒の枚数が不正です。');
    hand[PIECES[match[1]][0]] += count;
    text = text.slice(match[0].length);
  }
  return hand;
}

function readBoardRow(value, line) {
  const match = /^\s*\|([^|]+)\|\s*([一二三四五六七八九1-9])\s*$/.exec(cleanLine(value));
  if (!match) fail(line, '開始局面の盤面図を読み取れません。');
  const rank = RANKS.includes(match[2]) ? RANKS.indexOf(match[2]) + 1 : Number(match[2]);
  let text = match[1].replace(/[\s　]/g, '');
  const pieces = [];
  while (text) {
    let side = 'b';
    if (/^[vV▽△☖]/u.test(text)) { side = 'w'; text = text.slice(1); }
    else if (/^[▲☗]/u.test(text)) text = text.slice(1);
    if (/^[・･·.．]/u.test(text)) { pieces.push(null); text = text.slice(1); continue; }
    const token = PIECE_TOKENS.find(name => text.startsWith(name));
    if (!token) fail(line, '盤面図に不明な駒があります。');
    const [kind, promoted] = PIECES[token];
    pieces.push({ kind, promoted, side });
    text = text.slice(token.length);
  }
  if (pieces.length !== 9) fail(line, '盤面図は各段9マスで記述してください。');
  return { rank, pieces };
}

function isCoordinates(line) {
  return /^9\s+8\s+7\s+6\s+5\s+4\s+3\s+2\s+1$/.test(cleanLine(line).trim());
}

function initialPosition(preamble) {
  let handicap = '平手';
  let explicitSfen = null;
  let explicitTurn = null;
  const rows = new Map();
  const hands = {};
  const headers = {};
  for (const { raw, line } of preamble) {
    const text = raw.trim();
    if (!text || text.startsWith('#') || text.startsWith('*') || text.startsWith('&')) continue;
    if (text.startsWith('|')) {
      const row = readBoardRow(raw, line);
      if (rows.has(row.rank)) fail(line, '盤面図に同じ段が2回あります。');
      rows.set(row.rank, row.pieces);
      continue;
    }
    const hand = /^(先手|後手|下手|上手)の持(?:ち)?駒\s*[：:]\s*(.*)$/.exec(text);
    if (hand) { hands[hand[1] === '先手' || hand[1] === '下手' ? 'b' : 'w'] = readHand(hand[2], line); continue; }
    if (/^(先手|下手)番$/.test(text)) { explicitTurn = 'b'; continue; }
    if (/^(後手|上手)番$/.test(text)) { explicitTurn = 'w'; continue; }
    const header = /^([^：:]+)[：:]\s*(.*)$/.exec(text);
    if (header) {
      const name = header[1].trim();
      headers[name] = header[2].trim();
      if (name === '手合割') handicap = headers[name] || '平手';
      if (/^(開始局面SFEN|開始局面|SFEN)$/i.test(name) && /\//.test(headers[name])) explicitSfen = headers[name].replace(/^sfen\s+/i, '');
    }
  }
  let pos;
  if (rows.size) {
    if (rows.size !== 9) throw new Error('開始局面の盤面図は一段目から九段目まで必要です。');
    pos = createPosition(START_SFEN);
    pos.board = Array.from({ length: 9 }, (_, rank) => rows.get(rank + 1)).flat();
    for (const side of ['b', 'w']) pos.hands[side] = hands[side] || { P: 0, L: 0, N: 0, S: 0, G: 0, B: 0, R: 0, K: 0 };
    pos.turn = explicitTurn || (handicap !== '平手' && handicap !== 'その他' ? 'w' : 'b');
    if (explicitSfen && positionKey(createPosition(explicitSfen)) !== positionKey(pos)) throw new Error('開始局面のSFENと盤面図が一致しません。');
  } else if (explicitSfen) {
    pos = createPosition(explicitSfen);
    if (explicitTurn && pos.turn !== explicitTurn) throw new Error('開始局面のSFENと手番指定が一致しません。');
  } else {
    if (handicap === 'その他') throw new Error('「手合割：その他」のKIFには開始局面の盤面図が必要です。');
    pos = handicapPosition(handicap);
    if (explicitTurn) pos.turn = explicitTurn;
    for (const side of ['b', 'w']) if (hands[side]) pos.hands[side] = hands[side];
  }
  // The engine validates the assembled diagram as strictly as an ordinary SFEN.
  return { pos: createPosition(toSFEN(pos)), headers };
}

function moveToken(position, body, previousTo, line, { allowImplicitDrops = false } = {}) {
  let token = cleanLine(body).replace(/[\s　]/g, '');
  const sideMark = /^[▲△☗☖]/u.exec(token);
  if (sideMark) {
    const side = /[▲☗]/u.test(sideMark[0]) ? 'b' : 'w';
    if (position.turn !== side) fail(line, '指し手の先後と局面の手番が一致しません。');
    token = token.slice(sideMark[0].length);
  }
  let to;
  if (token.startsWith('同')) {
    if (previousTo === null || previousTo === undefined) fail(line, '初手には「同」を使えません。');
    to = previousTo;
    token = token.slice(1);
  } else {
    const square = /^([1-9])([一二三四五六七八九1-9])/.exec(token);
    if (!square) fail(line, `指し手「${body}」の移動先を読み取れません。`);
    const rank = RANKS.includes(square[2]) ? RANKS.indexOf(square[2]) + 1 : Number(square[2]);
    to = squareFromCoord(Number(square[1]), rank);
    token = token.slice(square[0].length);
  }
  const pieceName = PIECE_TOKENS.find(name => token.startsWith(name));
  if (!pieceName) fail(line, `指し手「${body}」の駒名を読み取れません。`);
  const [kind, promoted] = PIECES[pieceName];
  token = token.slice(pieceName.length);
  const decoration = /^([左右直上引寄行打成不]*)/.exec(token)[1];
  token = token.slice(decoration.length);
  const noPromote = decoration.includes('不成');
  const promote = !noPromote && decoration.includes('成');
  let drop = decoration.includes('打');
  const directions = decoration.replace(/不成|成|打/g, '');
  if (/不/.test(directions) || /(.)\1/.test(decoration) || (promoted && (promote || drop || noPromote))) fail(line, '成・不成・打の指定が不正です。');
  let from = null;
  const origin = /^\(([0-9])([0-9])\)/.exec(token);
  if (origin) {
    if (origin[1] === '0' && origin[2] === '0') drop = true;
    else if (origin[1] === '0' || origin[2] === '0') fail(line, '移動元の座標が不正です。');
    else from = squareFromCoord(Number(origin[1]), Number(origin[2]));
    token = token.slice(origin[0].length);
  }
  if (token && !/^\([0-9:]+(?:\/[0-9:]+)?\)(?:#.*)?$/.test(token) && !/^#/.test(token)) fail(line, `指し手の末尾「${token}」を読み取れません。`);
  if (drop && (promote || noPromote || promoted || from !== null || directions)) fail(line, '駒打ちの指定が不正です。');
  const legal = legalMoves(position);
  let candidates = legal.filter(move => {
    if (move.to !== to || !!move.promote !== promote) return false;
    if (drop) return move.drop === kind;
    if (move.drop || move.from === undefined) return false;
    const piece = position.board[move.from];
    return piece && piece.kind === kind && !!piece.promoted === promoted;
  });
  if (from !== null) candidates = candidates.filter(move => move.from === from);
  if (directions && candidates.length) {
    const all = [...candidates];
    const relativeX = move => (move.from % 9) * (position.turn === 'b' ? 1 : -1);
    const maxX = Math.max(...all.map(relativeX));
    const minX = Math.min(...all.map(relativeX));
    candidates = candidates.filter(move => {
      const advance = (Math.floor(to / 9) - Math.floor(move.from / 9)) * (position.turn === 'b' ? -1 : 1);
      if ((directions.includes('上') || directions.includes('行')) && advance <= 0) return false;
      if (directions.includes('引') && advance >= 0) return false;
      if (directions.includes('寄') && advance !== 0) return false;
      if (directions.includes('直') && (move.from % 9 !== to % 9 || advance <= 0)) return false;
      if (directions.includes('右') && relativeX(move) !== maxX) return false;
      if (directions.includes('左') && relativeX(move) !== minX) return false;
      return true;
    });
  }
  // KI2 omits 打 when no piece on the board can make this move. Keep KIF's
  // coordinate-based parsing unchanged unless the KI2 adapter opts in.
  if (allowImplicitDrops && !candidates.length && !drop && from === null &&
      !directions && !promoted && !promote && !noPromote) {
    candidates = legal.filter(move => move.drop === kind && move.to === to);
  }
  if (!candidates.length) fail(line, `「${body}」はこの局面の合法手ではありません。手番・駒の配置・移動元を確認してください。`);
  if (candidates.length > 1) fail(line, `「${body}」の移動元を一つに決められません。(77)のような移動元座標を付けてください。`);
  return candidates[0];
}

/** Parse a complete record atomically. Any invalid move rejects the import. */
export function parseKIF(text, { title, allowImplicitDrops = false } = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('KIFファイルが空です。');
  if (/^[{\[]/.test(text.trim())) throw new Error('JSONファイルです。定跡JSONの読み込みを選んでください。');
  if (text.length > MAX_TEXT_LENGTH) throw new Error('KIFテキストが大きすぎます。20 MB以下にしてください。');
  const lines = text.replace(/^\uFEFF/, '').replace(/\x1a\s*$/, '').split(/\r\n|\n|\r/);
  const preamble = [];
  for (let i = 0; i < lines.length; i++) {
    const line = cleanLine(lines[i]).trim();
    if (!isCoordinates(line) && /^\d+\s+/.test(line)) break;
    if (/^変化\s*[：:]/.test(line)) break;
    preamble.push({ raw: lines[i], line: i + 1 });
  }
  const { pos, headers } = initialPosition(preamble);
  const library = emptyLibrary();
  const book = createBook(library, String(title || headers['表題'] || headers['棋戦'] || '読み込んだ棋譜').trim() || '読み込んだ棋譜', null, toSFEN(pos));
  const warnings = new Set();
  let path = [book.root];
  let pathMoves = [];
  const completedPaths = [];
  let pending = [];
  const seenComments = new Map();
  let moveCount = 0;
  let variationCount = 0;
  let recognized = false;
  let ended = false;
  const flushComments = () => {
    if (!pending.length) return;
    const key = path[path.length - 1];
    const block = pending.join('\n');
    pending = [];
    if (!block.trim()) return;
    if (!seenComments.has(key)) seenComments.set(key, new Set());
    if (seenComments.get(key).has(block)) return;
    seenComments.get(key).add(block);
    const old = book.nodes[key].comment;
    if (old) warnings.add('同一局面に異なるコメントがある場合は、両方を結合して保存しました。');
    setNodeMeta(book, key, { comment: old ? `${old}\n\n${block}` : block });
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const normalized = cleanLine(raw).trim();
    const line = i + 1;
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('*')) {
      recognized = true;
      const content = trimmed.slice(1);
      const evaluation = /^\[%joseki-eval\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+))\]$/.exec(content.trim());
      if (evaluation) {
        const score = Number(evaluation[1]);
        if (!Number.isFinite(score)) fail(line, '評価値が不正です。');
        const node = book.nodes[path[path.length - 1]];
        if (node.score !== null && node.score !== score) warnings.add('同一局面に異なる評価値があったため、先に読み込んだ値を保持しました。');
        else setNodeMeta(book, path[path.length - 1], { score });
      } else pending.push(raw.slice(raw.indexOf('*') + 1));
      continue;
    }
    if (trimmed.startsWith('&')) {
      recognized = true;
      warnings.add('KIFのしおりは取り込んでいません。復習対象はアプリ内でチェックしてください。');
      continue;
    }
    const variation = /^変化\s*[：:]\s*(\d+)\s*手\s*$/.exec(normalized);
    if (variation) {
      flushComments();
      const number = Number(variation[1]);
      if (number < 1) fail(line, '変化の開始手数は1以上にしてください。');
      completedPaths.push({ path: [...path], moves: [...pathMoves] });
      let base = { path, moves: pathMoves };
      if (number > path.length) base = [...completedPaths].reverse().find(candidate => candidate.path.length >= number);
      if (!base || number > base.path.length) fail(line, `${number}手目からの変化に対応する元の手順がありません。`);
      path = base.path.slice(0, number);
      pathMoves = base.moves.slice(0, number - 1);
      variationCount++;
      ended = false;
      recognized = true;
      continue;
    }
    if (/^変化\s*[：:]/.test(normalized)) fail(line, '変化は「変化：3手」のように記述してください。');
    if (isCoordinates(raw)) continue;
    const moveLine = /^(\d+)\s+(.+)$/.exec(normalized);
    if (moveLine) {
      flushComments();
      const number = Number(moveLine[1]);
      if (ended) fail(line, '終局後の指し手には「変化：N手」を付けてください。複数の対局は別々に読み込んでください。');
      if (number !== path.length) fail(line, `手数が連続していません。次は${path.length}手目です。`);
      const body = moveLine[2];
      const terminal = TERMINALS.find(name => body.replace(/^[▲△☗☖]\s*/u, '').startsWith(name));
      if (terminal) {
        ended = true;
        warnings.add('消費時間・終局結果は定跡データに保存していません。');
        recognized = true;
        continue;
      }
      const key = path[path.length - 1];
      const position = createPosition(book.nodes[key].sfen);
      const previousTo = pathMoves.length ? parseUSI(pathMoves[pathMoves.length - 1]).to : null;
      const move = moveToken(position, body, previousTo, line, { allowImplicitDrops });
      const added = addMove(book, key, move);
      path.push(added.to);
      pathMoves.push(moveUSI(move));
      if (/\(\s*[0-9]+:/.test(body)) warnings.add('消費時間・終局結果は定跡データに保存していません。');
      moveCount++;
      if (moveCount > MAX_MOVES) fail(line, '一度に読み込める指し手は10万手までです。');
      recognized = true;
      continue;
    }
    if (/^まで\s*\d+\s*手/.test(normalized)) { ended = true; warnings.add('消費時間・終局結果は定跡データに保存していません。'); continue; }
    if (/^手数[-ー―－]*指[し]?手/.test(normalized)) { recognized = true; continue; }
    if (normalized.startsWith('|') || /^[+＋][-ー―－]+[+＋]$/.test(normalized) || /^(先手|後手|上手|下手)番$/.test(normalized)) {
      if (moveCount) fail(line, '指し手の途中に開始局面の盤面図があります。');
      recognized = true;
      continue;
    }
    if (/^[^：:]+[：:]/.test(trimmed) && !moveCount && !variationCount) { recognized = true; continue; }
    fail(line, `「${trimmed.slice(0, 70)}」をKIF形式として読み取れません。KI2・CSAなどはKIFへ変換してください。`);
  }
  flushComments();
  if (!recognized) throw new Error('KIFの指し手・盤面図・ヘッダーが見つかりません。');
  return { book, warnings: [...warnings], moveCount, variationCount };
}

function kifMove(position, move, previousTo) {
  const { file, rank } = squareToCoord(move.to);
  const destination = previousTo === move.to ? '同　' : `${FILES[file - 1]}${RANKS[rank - 1]}`;
  if (move.drop) return `${destination}${BASE_NAMES[move.drop]}打`;
  const piece = position.board[move.from];
  const origin = squareToCoord(move.from);
  return `${destination}${piece.promoted ? PROMOTED_NAMES[piece.kind] : BASE_NAMES[piece.kind]}${move.promote ? '成' : ''}(${origin.file}${origin.rank})`;
}

function handText(hand) {
  const parts = ['R', 'B', 'G', 'S', 'N', 'L', 'P'].filter(kind => hand[kind] > 0).map(kind => `${BASE_NAMES[kind]}${hand[kind] > 1 ? hand[kind] : ''}`);
  return parts.join('　') || 'なし';
}

function positionHeader(position) {
  for (const name of Object.keys(HANDICAPS)) {
    if (positionKey(handicapPosition(name)) === positionKey(position)) return [`手合割：${name}`];
  }
  const lines = ['手合割：その他', `後手の持駒：${handText(position.hands.w)}`, '  ９ ８ ７ ６ ５ ４ ３ ２ １', '+---------------------------+'];
  for (let rank = 0; rank < 9; rank++) {
    const cells = position.board.slice(rank * 9, rank * 9 + 9).map(piece => {
      if (!piece) return ' ・';
      return `${piece.side === 'w' ? 'v' : ' '}${piece.promoted ? BOARD_PROMOTED[piece.kind] : BASE_NAMES[piece.kind]}`;
    });
    lines.push(`|${cells.join('')}|${RANKS[rank]}`);
  }
  lines.push('+---------------------------+', `先手の持駒：${handText(position.hands.b)}`, position.turn === 'b' ? '先手番' : '後手番');
  return lines;
}

/** Export the selected path or all variations. A repeated position on one path ends that path. */
export function exportKIF(book, { path, mode = 'all', title, maxLines = 20000 } = {}) {
  if (!book || !book.nodes?.[book.root] || !book.edges) throw new Error('書き出す定跡が不正です。');
  if (!['all', 'line'].includes(mode)) throw new Error('書き出し範囲はlineまたはallを指定してください。');
  const limit = Math.max(1, Math.min(100000, Math.floor(Number(maxLines) || 20000)));
  const warnings = new Set();
  const initial = createPosition(book.nodes[book.root].sfen);
  const safeTitle = String(title || book.title || '定跡').replace(/[\r\n\u0000-\u001f]/g, ' ').trim();
  const lines = ['# ---- Joseki Notebook KIF ----', `表題：${safeTitle}`, ...positionHeader(initial), '先手：先手', '後手：後手', '手数----指手---------消費時間--'];
  const note = key => {
    const node = book.nodes[key];
    if (node.comment) for (const line of String(node.comment).replace(/\r\n|\r/g, '\n').split('\n')) lines.push(`*${line}`);
    if (typeof node.score === 'number' && Number.isFinite(node.score)) lines.push(`*[%joseki-eval ${node.score}]`);
  };
  note(book.root);
  let emitted = 0;
  const positions = new Map([[book.root, initial]]);
  const parsedMoves = new Map();
  const legal = new Map();
  const getPosition = key => {
    if (!book.nodes[key]) throw new Error('書き出す指し手の行き先がありません。');
    if (!positions.has(key)) positions.set(key, createPosition(book.nodes[key].sfen));
    return positions.get(key);
  };
  const getMove = (key, edge) => {
    const cacheKey = `${key}\n${edge.usi}`;
    if (parsedMoves.has(cacheKey)) return parsedMoves.get(cacheKey);
    const position = getPosition(key);
    const move = parseUSI(edge.usi);
    if (!legal.has(key)) legal.set(key, new Set(legalMoves(position).map(moveUSI)));
    if (!move || !legal.get(key).has(edge.usi) || positionKey(applyMove(position, move)) !== edge.to || !book.nodes[edge.to]) throw new Error('不正な指し手が含まれるためKIFを書き出せません。');
    parsedMoves.set(cacheKey, move);
    return move;
  };
  const appendMove = (route, edge) => {
    const from = route[route.length - 1];
    const move = getMove(from, edge);
    let previousTo = null;
    if (route.length > 1) {
      const previous = (book.edges[route[route.length - 2]] || []).find(candidate => candidate.to === from);
      if (!previous) throw new Error('選択した手順が定跡につながっていません。');
      previousTo = parseUSI(previous.usi).to;
    }
    lines.push(`${String(route.length).padStart(4, ' ')} ${kifMove(getPosition(from), move, previousTo)}`);
    emitted++;
    note(edge.to);
  };
  if (mode === 'line') {
    let selected = path;
    if (!selected) {
      selected = [book.root];
      const seen = new Set(selected);
      while ((book.edges[selected[selected.length - 1]] || []).length && selected.length <= limit) {
        const edge = book.edges[selected[selected.length - 1]][0];
        selected.push(edge.to);
        if (seen.has(edge.to)) { warnings.add('循環する手順は同じ局面へ戻ったところで終了しています。'); break; }
        seen.add(edge.to);
      }
    }
    if (!Array.isArray(selected) || selected[0] !== book.root) throw new Error('選択した手順は定跡の開始局面から指定してください。');
    for (let i = 1; i < selected.length; i++) {
      if (emitted >= limit) { warnings.add(`出力上限${limit}手に達したため、途中までの書き出しです。全データの保存にはJSONを使ってください。`); break; }
      const edge = (book.edges[selected[i - 1]] || []).find(candidate => candidate.to === selected[i]);
      if (!edge) throw new Error('選択した手順に登録されていない指し手があります。');
      appendMove(selected.slice(0, i), edge);
    }
  } else {
    // Deeper side branches are written before their ancestors, as conventional KIF variations expect.
    const tasks = [{ route: [book.root], edge: null, main: true }];
    let truncated = false;
    while (tasks.length && !truncated) {
      const task = tasks.pop();
      const route = [...task.route];
      const seen = new Set(route);
      if (!task.main) lines.push('', `変化：${route.length}手`);
      let forced = task.edge;
      while (true) {
        const key = route[route.length - 1];
        const edges = book.edges[key] || [];
        let edge = forced;
        if (!edge) {
          if (!edges.length) break;
          for (let i = edges.length - 1; i >= 1; i--) tasks.push({ route: [...route], edge: edges[i], main: false });
          edge = edges[0];
        }
        forced = null;
        if (emitted >= limit) { truncated = true; break; }
        appendMove(route, edge);
        route.push(edge.to);
        if (seen.has(edge.to)) {
          lines.push('# 同一局面に戻るため、この変化はここで終了。');
          warnings.add('循環する変化は同じ局面へ戻ったところで終了しています。局面と接続はJSONで完全に保存できます。');
          break;
        }
        seen.add(edge.to);
      }
    }
    if (truncated) warnings.add(`出力上限${limit}手に達したため、すべての変化を書き出せていません。全データの保存にはJSONを使ってください。`);
  }
  return { text: `${lines.join('\r\n')}\r\n`, warnings: [...warnings] };
}
