/* Clipboard/file record formats. All parsing stays on the device. */
import { START_SFEN, createPosition, toSFEN, squareFromCoord } from './engine.js';
import { emptyLibrary, createBook, addMove, setNodeMeta } from './model.js';
import { parseKIF } from './kif.js';

const MAX_TEXT_LENGTH = 20 * 1024 * 1024;
const MAX_MOVES = 100000;
const digits = text => text.replace(/[０-９]/g, char => String(char.charCodeAt(0) - 0xff10));
const RECORD_HEADER = /^(?:手合割|表題|棋戦|先手|後手|下手|上手|開始日時|終了日時|開始局面SFEN|開始局面|SFEN|(?:先手|後手|下手|上手)の持(?:ち)?駒)\s*[：:]/i;
const SIDE = /^[▲△☗☖]/u;
const TERMINAL = /^(?:反則勝ち|反則負け|入玉勝ち|切れ負け|時間切れ|持将棋|千日手|不戦勝|不戦敗|中断|投了|詰み|不詰)(?:\s|$)/;
const OMITTED_RESULT = '消費時間・終局結果は定跡データに保存していません。';

function recordTitle(headers, override) {
  const players = [headers['先手'] || headers['下手'], headers['後手'] || headers['上手']].filter(Boolean);
  return String(override || headers['表題'] || (players.length === 2 ? players.join(' 対 ') : '') ||
    headers['棋戦'] || '読み込んだ棋譜').trim().slice(0, 200) || '読み込んだ棋譜';
}

function japaneseTitle(text, override) {
  const headers = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (/^\d+\s+/.test(digits(line)) || SIDE.test(line) || /^変化\s*[：:]/.test(line)) break;
    const header = /^([^：:]+)[：:]\s*(.*)$/.exec(line);
    if (header) headers[header[1].trim()] = header[2].trim();
  }
  return recordTitle(headers, override);
}

// KI2 uses a side marker for each move, including several moves on one line.
// Retain the existing KIF parser's setup, legality, annotations and variations.
function parseKI2(text, title) {
  const lines = [];
  let number = 1;
  let seenMove = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const variation = /^変化\s*[：:]\s*(\d+)\s*手\s*$/.exec(digits(line));
    if (variation) { number = Number(variation[1]); lines.push(raw); continue; }
    if (SIDE.test(line)) {
      for (const token of line.split(/(?=[▲△☗☖])/u).filter(Boolean)) {
        lines.push(`${number++} ${token.trim()}`);
        seenMove = true;
      }
    } else if (seenMove && TERMINAL.test(line)) lines.push(`${number++} ${line}`);
    else lines.push(raw);
  }
  try { return { ...parseKIF(lines.join('\n'), { title, allowImplicitDrops: true }), format: 'KI2' }; }
  catch (error) { throw new Error(error.message.replace(/^KIF /, 'KI2（展開後）')); }
}

const CSA_PIECES = {
  FU: ['P', false], KY: ['L', false], KE: ['N', false], GI: ['S', false],
  KI: ['G', false], KA: ['B', false], HI: ['R', false], OU: ['K', false],
  TO: ['P', true], NY: ['L', true], NK: ['N', true], NG: ['S', true],
  UM: ['B', true], RY: ['R', true],
};
const MATERIAL = { P: 18, L: 4, N: 4, S: 4, G: 4, B: 2, R: 2, K: 2 };
const CSA_RESULTS = new Set(['TORYO', 'CHUDAN', 'SENNICHITE', 'TIME_UP', 'ILLEGAL_MOVE',
  '+ILLEGAL_ACTION', '-ILLEGAL_ACTION', 'JISHOGI', 'KACHI', 'HIKIWAKE', 'MAX_MOVES', 'TSUMI', 'FUZUMI', 'ERROR']);
const csaError = (line, message) => { throw new Error(`CSA ${line}行目：${message}`); };
const sideOf = sign => sign === '+' ? 'b' : 'w';

function csaPiece(code, side, line) {
  const piece = CSA_PIECES[code];
  if (!piece) csaError(line, `不明な駒「${code}」です。`);
  return { kind: piece[0], promoted: piece[1], side };
}

function remainingMaterial(position, line) {
  const left = { ...MATERIAL };
  for (const piece of position.board) if (piece) left[piece.kind]--;
  for (const side of ['b', 'w']) for (const kind of Object.keys(left)) left[kind] -= position.hands[side][kind] || 0;
  if (Object.values(left).some(count => count < 0)) csaError(line, '開始局面の駒の総数が多すぎます。');
  return left;
}

function parseCSA(text, title) {
  let position = createPosition(START_SFEN);
  position.board.fill(null);
  const headers = {};
  const warnings = new Set();
  const rows = new Set();
  let setup = false, initial = false, allPieces = false, ended = false, timeAllowed = false;
  let book = null, key = null, moveCount = 0;
  const statements = text.split('\n').flatMap((raw, index) => {
    // Names, metadata and comments may themselves contain commas.
    const parts = /^[\s]*(?:'|N[+-]|\$)/.test(raw) ? [raw] : raw.split(',');
    return parts.map(part => ({ text: part.trim(), line: index + 1 }));
  });
  const appendComment = comment => {
    if (!comment.trim()) return;
    const old = book.nodes[key].comment;
    setNodeMeta(book, key, { comment: old ? `${old}\n${comment}` : comment });
  };
  for (const { text: line, line: lineNumber } of statements) {
    if (!line) continue;
    if (line.startsWith("'**")) {
      if (!book) csaError(lineNumber, '評価値は開始局面の手番指定の後に記述してください。');
      const evaluation = /^'\*\*\s+([+-]?\d+)(?:\s+(.*))?$/.exec(line);
      if (!evaluation || !Number.isFinite(Number(evaluation[1]))) csaError(lineNumber, '評価値の表記が不正です。');
      const score = Number(evaluation[1]);
      if (book.nodes[key].score === null) setNodeMeta(book, key, { score });
      else if (book.nodes[key].score !== score) warnings.add('同一局面の評価値は先に読み込んだ値を保持しました。');
      if (evaluation[2]) warnings.add('CSAの読み筋・探索ノード数は取り込んでいません。');
      continue;
    }
    if (line.startsWith("'*")) {
      if (!book) csaError(lineNumber, '局面コメントは開始局面の手番指定の後に記述してください。');
      appendComment(line.slice(2)); continue;
    }
    if (line.startsWith("'")) continue;
    if (line === '/') csaError(lineNumber, '複数の対局は1局ずつ貼り付けてください。');
    if (line.startsWith('V')) {
      if (setup || book || !/^V(?:2(?:\.[12])?|3\.0)$/.test(line)) csaError(lineNumber, 'CSAのバージョン指定が不正、または未対応です。');
      continue;
    }
    if (/^N[+-]/.test(line) || line.startsWith('$')) {
      if (setup || book) csaError(lineNumber, '棋譜情報は開始局面より前に記述してください。');
      if (/^N[+-]/.test(line)) headers[line[1] === '+' ? '先手' : '後手'] = line.slice(2).trim();
      else {
        const match = /^\$([A-Z_+-]+):(.*)$/.exec(line);
        if (!match) csaError(lineNumber, '棋譜情報の表記が不正です。');
        if (match[1] === 'EVENT') headers['棋戦'] = match[2].trim();
        if (match[1] === 'NOTE') headers.note = match[2].replace(/\\(n|\\)/g, (_, char) => char === 'n' ? '\n' : '\\');
      }
      continue;
    }
    if (line.startsWith('P')) {
      if (book) csaError(lineNumber, '手番指定の後に開始局面があります。');
      if (allPieces) csaError(lineNumber, '00ALは駒の配置の最後に記述してください。');
      const compact = line.replace(/\s/g, '');
      if (compact.startsWith('PI')) {
        if (setup) csaError(lineNumber, 'PIと別の開始局面指定を重ねることはできません。');
        position = createPosition(START_SFEN);
        initial = true;
        const pieces = compact.slice(2);
        if (pieces.length % 4) csaError(lineNumber, '駒落ちの指定が不正です。');
        for (let i = 0; i < pieces.length; i += 4) {
          const part = pieces.slice(i, i + 4);
          if (!/^[1-9]{2}[A-Z]{2}$/.test(part)) csaError(lineNumber, '駒落ちの指定が不正です。');
          const square = squareFromCoord(Number(part[0]), Number(part[1]));
          const expected = csaPiece(part.slice(2), 'w', lineNumber);
          const piece = position.board[square];
          if (!piece || piece.kind !== expected.kind || piece.promoted !== expected.promoted) csaError(lineNumber, '取り除く駒と初期配置が一致しません。');
          position.board[square] = null;
        }
      } else if (/^P[1-9]/.test(compact)) {
        const rank = Number(compact[1]);
        if (initial || rows.has(rank)) csaError(lineNumber, '開始局面の段が重複しています。');
        const body = compact.slice(2);
        const cells = body.match(/[+-][A-Z]{2}|\*/g) || [];
        if (cells.length !== 9 || cells.join('') !== body) csaError(lineNumber, '盤面の各段には9マス必要です。');
        rows.add(rank);
        cells.forEach((cell, index) => {
          if (cell === '*') return;
          const square = squareFromCoord(9 - index, rank);
          if (position.board[square]) csaError(lineNumber, '同じマスに複数の駒があります。');
          position.board[square] = csaPiece(cell.slice(1), sideOf(cell[0]), lineNumber);
        });
      } else if (/^P[+-]/.test(compact)) {
        const side = sideOf(compact[1]), pieces = compact.slice(2);
        if (pieces.length % 4) csaError(lineNumber, '盤上の駒・持ち駒の指定が不正です。');
        for (let i = 0; i < pieces.length; i += 4) {
          const part = pieces.slice(i, i + 4);
          if (part === '00AL') {
            if (i + 4 !== pieces.length) csaError(lineNumber, '00ALは駒の配置の最後に記述してください。');
            const left = remainingMaterial(position, lineNumber);
            for (const kind of Object.keys(left)) if (kind !== 'K') position.hands[side][kind] += left[kind];
            allPieces = true; continue;
          }
          if (!/^(?:00|[1-9]{2})[A-Z]{2}$/.test(part)) csaError(lineNumber, '盤上の駒・持ち駒の指定が不正です。');
          const piece = csaPiece(part.slice(2), side, lineNumber);
          if (part.startsWith('00')) {
            if (piece.promoted || piece.kind === 'K') csaError(lineNumber, '成駒・玉は持ち駒にできません。');
            position.hands[side][piece.kind]++;
          } else {
            const square = squareFromCoord(Number(part[0]), Number(part[1]));
            if (position.board[square]) csaError(lineNumber, '同じマスに複数の駒があります。');
            position.board[square] = piece;
          }
        }
      } else csaError(lineNumber, '開始局面の表記を読み取れません。');
      setup = true; continue;
    }
    if (line === '+' || line === '-') {
      if (book) csaError(lineNumber, '手番指定が重複しています。');
      position.turn = sideOf(line);
      remainingMaterial(position, lineNumber);
      try { book = createBook(emptyLibrary(), recordTitle(headers, title), null, toSFEN(position)); }
      catch (error) { csaError(lineNumber, error.message); }
      key = book.root;
      if (headers.note) appendComment(headers.note);
      continue;
    }
    if (/^[+-]/.test(line)) {
      if (!book) csaError(lineNumber, '開始局面と手番（+ または -）を含めて貼り付けてください。');
      if (ended) csaError(lineNumber, '終局後に指し手があります。複数の対局は1局ずつ貼り付けてください。');
      const match = /^([+-])((?:00|[1-9]{2}))([1-9]{2})([A-Z]{2})$/.exec(line);
      if (!match) csaError(lineNumber, '指し手の表記が不正です。');
      position = createPosition(book.nodes[key].sfen);
      if (position.turn !== sideOf(match[1])) csaError(lineNumber, '指し手の先後と局面の手番が一致しません。');
      const after = csaPiece(match[4], position.turn, lineNumber);
      const to = squareFromCoord(Number(match[3][0]), Number(match[3][1]));
      let move;
      if (match[2] === '00') {
        if (after.promoted || after.kind === 'K') csaError(lineNumber, '成駒・玉は打てません。');
        move = { drop: after.kind, to };
      } else {
        const from = squareFromCoord(Number(match[2][0]), Number(match[2][1]));
        const before = position.board[from];
        if (!before || before.kind !== after.kind || (before.promoted && !after.promoted)) csaError(lineNumber, '移動前後の駒が一致しません。');
        move = { from, to, promote: !before.promoted && after.promoted };
      }
      try { key = addMove(book, key, move).to; }
      catch (error) { csaError(lineNumber, error.message); }
      if (++moveCount > MAX_MOVES) csaError(lineNumber, '一度に読み込める指し手は10万手までです。');
      timeAllowed = true; continue;
    }
    if (line.startsWith('%')) {
      if (!book || ended || !CSA_RESULTS.has(line.slice(1))) csaError(lineNumber, '終局・特殊手の指定が不正、または未対応です。');
      ended = true; timeAllowed = true; warnings.add(OMITTED_RESULT); continue;
    }
    if (line.startsWith('T')) {
      if (!timeAllowed || !/^T\d+(?:\.\d{1,3})?$/.test(line)) csaError(lineNumber, '消費時間の指定が不正です。');
      timeAllowed = false; warnings.add(OMITTED_RESULT); continue;
    }
    csaError(lineNumber, `「${line.slice(0, 50)}」を読み取れません。`);
  }
  if (!book) throw new Error('CSAの開始局面と手番（+ または -）が見つかりません。');
  return { book, warnings: [...warnings], format: 'CSA', moveCount, variationCount: 0 };
}

/** Detect and parse a pasted record atomically, before touching the library. */
export function parseRecordText(input, { title } = {}) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('棋譜のテキストを貼り付けてください。');
  if (input.length > MAX_TEXT_LENGTH) throw new Error('棋譜テキストは20 MB以下にしてください。');
  if (input.includes('\0')) throw new Error('棋譜に不正な文字が含まれています。');
  const text = input.replace(/^\uFEFF/, '').replace(/\x1a\s*$/, '').replace(/\r\n?|\n/g, '\n').trim();
  if (/^[{\[]/.test(text)) throw new Error('JSON定跡帳は「ファイルを選択」から読み込んでください。');
  const lines = text.split('\n').map(line => line.trim());
  const hasKifMove = lines.some(line => /^\d+\s+(?:[▲△☗☖]?\s*(?:[1-9][一二三四五六七八九1-9]|同)|中断|投了)/u.test(digits(line)));
  const hasKi2Move = lines.some(line => SIDE.test(line));
  const hasCsa = lines.some(line => /^(?:V\d|PI(?:\s|[1-9]|$)|P[1-9+-]|N[+-]|[+-]\d{4}[A-Z]{2}(?:,|$))/.test(line));
  const hasSetup = lines.some(line => RECORD_HEADER.test(line) || /^\|[^|]+\|/.test(line));
  const hasPosition = lines.some(line => /^(?:手合割|開始局面SFEN|開始局面|SFEN)\s*[：:]|^\|[^|]+\|/i.test(line));
  if (!hasKifMove && !hasKi2Move && !hasCsa && !hasPosition && /https?:\/\//i.test(text)) {
    throw new Error('URLだけでは読み込めません。棋譜の「KIF形式でコピー」などで、指し手を含むテキストをコピーしてください。');
  }
  if (hasCsa) return parseCSA(text, title);
  const inferredTitle = japaneseTitle(text, title);
  if (hasKi2Move && !hasKifMove) return parseKI2(text, inferredTitle);
  if (hasKifMove || hasSetup) return { ...parseKIF(text, { title: inferredTitle }), format: 'KIF' };
  throw new Error('KIF・KI2・CSA形式の棋譜が見つかりません。指し手を含むテキストを貼り付けてください。');
}
