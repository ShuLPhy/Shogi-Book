import test from 'node:test';
import assert from 'node:assert/strict';
import { START_SFEN, createPosition, positionKey, squareFromCoord } from '../dist/js/engine.js';
import { emptyLibrary, createBook, addMove, setNodeMeta } from '../dist/js/model.js';
import { exportKIF, parseKIF } from '../dist/js/kif.js';
import { parseRecordText } from '../dist/js/record-import.js';

function expectedBook(moves = [], sfen = START_SFEN) {
  const book = createBook(emptyLibrary(), '比較用', null, sfen);
  let key = book.root;
  for (const move of moves) key = addMove(book, key, move).to;
  return { book, key };
}
function graph(book) {
  return { root: book.root, nodes: Object.keys(book.nodes).sort(),
    edges: Object.entries(book.edges).flatMap(([from, moves]) => moves.map(move => `${from}:${move.usi}:${move.to}`)).sort() };
}
function sameMoves(imported, moves, sfen) { assert.deepEqual(graph(imported.book), graph(expectedBook(moves, sfen).book)); }

test('pasted KIF derives a useful name and retains variation annotations', () => {
  const { book, key } = expectedBook(['7g7f', '3c3d', '2g2f']);
  const branch = addMove(book, book.edges[book.root][0].to, '8c8d').to;
  setNodeMeta(book, branch, { comment: '別の応手', score: -30 });
  setNodeMeta(book, key, { comment: '合流も保持' });
  const source = exportKIF(book).text.replace('表題：比較用', '棋戦：将棋ウォーズ')
    .replace('先手：先手', '先手：山田二段').replace('後手：後手', '後手：佐藤初段');
  const imported = parseRecordText(source);
  assert.equal(imported.format, 'KIF');
  assert.equal(imported.book.title, '山田二段 対 佐藤初段');
  assert.deepEqual(graph(imported.book), graph(book));
  assert.equal(imported.book.nodes[branch].comment, '別の応手');
  assert.equal(imported.book.nodes[branch].score, -30);
  assert.equal(imported.variationCount, 1);
});

test('an explicit book title overrides player names; caller title overrides both', () => {
  const source = '表題：研究棋譜\n先手：山田\n後手：佐藤\n1 ７六歩(77)';
  assert.equal(parseRecordText(source).book.title, '研究棋譜');
  assert.equal(parseRecordText(source, { title: 'ファイルの名前' }).book.title, 'ファイルの名前');
  assert.equal(parseRecordText('棋戦：将棋ウォーズ\n1 ７六歩(77)').book.title, '将棋ウォーズ');
});

test('KIF clipboard text accepts BOM, full-width numbers, CRLF and bare numbered moves', () => {
  const imported = parseRecordText('\uFEFF１　７六歩（７７）\r\n２　３四歩（３３）\r\n');
  sameMoves(imported, ['7g7f', '3c3d']);
  assert.equal(imported.format, 'KIF');
});

test('valid position-only KIF and custom starting positions survive detection', () => {
  const setup = parseRecordText('手合割：二枚落ち');
  assert.equal(setup.moveCount, 0);
  assert.equal(createPosition(setup.book.root).turn, 'w');
  const { book } = expectedBook([], '4k4/9/9/9/9/9/9/9/4K4 w 2Pr 1');
  assert.deepEqual(graph(parseRecordText(exportKIF(book).text).book), graph(book));
  assert.equal(parseRecordText('URL：https://example.com/record\n手合割：二枚落ち').book.root, setup.book.root);
});

test('KI2 supports several moves per line, Japanese names, 同 and promotion', () => {
  const imported = parseRecordText('先手：山田\n後手：佐藤\n▲７六歩 △３四歩\n▲２二角成 △同　銀\nまで4手で中断');
  assert.equal(imported.format, 'KI2');
  assert.equal(imported.book.title, '山田 対 佐藤');
  sameMoves(imported, ['7g7f', '3c3d', '8h2b+', '3a2b']);
  assert(imported.warnings.some(message => message.includes('終局結果')));
});

test('KI2 supports shogi piece markers and no spaces between moves', () => {
  sameMoves(parseRecordText('☗２六歩☖８四歩☗２五歩☖８五歩'), ['2g2f', '8c8d', '2f2e', '8d8e']);
});

test('KI2 variation starts use the correct existing prefix', () => {
  const imported = parseRecordText('▲７六歩△３四歩▲２六歩\n変化：2手\n△８四歩▲２六歩');
  const { book } = expectedBook(['7g7f', '3c3d', '2g2f']);
  const start = book.edges[book.root][0].to;
  addMove(book, addMove(book, start, '8c8d').to, '2g2f');
  assert.deepEqual(graph(imported.book), graph(book));
  assert.equal(imported.variationCount, 1);
});

test('KI2 omitted 打 is resolved only when no board move fits', () => {
  const sfen = '4k4/9/9/9/9/9/9/9/4K4 b P 1';
  const imported = parseRecordText(`開始局面SFEN：${sfen}\n▲７六歩`);
  sameMoves(imported, ['P*7f'], sfen);
  assert.throws(() => parseKIF(`開始局面SFEN：${sfen}\n1 ７六歩`), /合法手/);
  assert.throws(() => parseRecordText(`開始局面SFEN：${sfen}\n▲７六歩右`), /合法手/);
  const both = '4k4/9/9/9/9/9/9/9/4KG3 b G 1';
  sameMoves(parseRecordText(`開始局面SFEN：${both}\n▲５八金`), ['4i5h'], both);
  sameMoves(parseRecordText(`開始局面SFEN：${both}\n▲５八金打`), ['G*5h'], both);
});

test('KI2 relative direction and non-promotion are validated against the board', () => {
  const sfen = '4k4/9/4P4/9/9/9/9/9/3GKG3 b - 1';
  sameMoves(parseRecordText(`開始局面SFEN：${sfen}\n▲５八金右`), ['4i5h'], sfen);
  sameMoves(parseRecordText(`開始局面SFEN：${sfen}\n▲５二歩不成`), ['5c5b'], sfen);
  assert.throws(() => parseRecordText(`開始局面SFEN：${sfen}\n▲５八金`), /一つに決め/);
});

test('invalid KI2 text rejects the whole record rather than returning a prefix', () => {
  for (const source of ['▲７六歩△８五歩', '△７六歩', '▲７六歩 余計な文字 △３四歩',
    '▲７六歩△３四歩\n途中に文章があります', '▲７六歩△投了▲２六歩',
    '▲７六歩△３四歩\nまで2手で後手の勝ち\n▲２六歩']) {
    assert.throws(() => parseRecordText(source));
  }
});

test('CSA standard game handles comma statements, time, names and a terminal', () => {
  const imported = parseRecordText("'CSA encoding=UTF-8\nV3.0\nN+山田,二段\nN-佐藤初段\n$EVENT:将棋ウォーズ\nPI\n+\n+7776FU,T0\n-3334FU,T6.123\n%TORYO\nT1");
  assert.equal(imported.format, 'CSA');
  assert.equal(imported.book.title, '山田,二段 対 佐藤初段');
  sameMoves(imported, ['7g7f', '3c3d']);
  assert.equal(imported.warnings.length, 1);
});

test('CSA board rows produce exactly the standard initial position', () => {
  const rows = `P1-KY-KE-GI-KI-OU-KI-GI-KE-KY
P2 * -HI *  *  *  *  * -KA *
P3-FU-FU-FU-FU-FU-FU-FU-FU-FU
P4 *  *  *  *  *  *  *  *  *
P5 *  *  *  *  *  *  *  *  *
P6 *  *  *  *  *  *  *  *  *
P7+FU+FU+FU+FU+FU+FU+FU+FU+FU
P8 * +KA *  *  *  *  * +HI *
P9+KY+KE+GI+KI+OU+KI+GI+KE+KY
+
+2726FU`;
  sameMoves(parseRecordText(rows), ['2g2f']);
});

test('CSA handicaps validate the removed pieces and preserve the side to move', () => {
  const imported = parseRecordText('PI82HI22KA\n-\n-3334FU');
  assert.equal(imported.book.root, parseKIF('手合割：二枚落ち').book.root);
  assert.equal(imported.moveCount, 1);
  const position = createPosition(imported.book.root);
  assert.equal(position.board[squareFromCoord(8, 2)], null);
  assert.throws(() => parseRecordText('PI82KA\n-'), /一致しません/);
  assert.throws(() => parseRecordText('PI82HI82HI\n-'), /一致しません/);
});

test('CSA custom pieces, hands, drops, captures and promotions remain legal', () => {
  const imported = parseRecordText('P+59OU53FU00KA\nP-51OU\n+\n+0055KA\n-5141OU\n+5352TO');
  sameMoves(imported, ['B*5e', '5a4a', '5c5b+'], '4k4/9/4P4/9/9/9/9/9/4K4 b B 1');
  sameMoves(parseRecordText('PI\n+\n+7776FU\n-3334FU\n+8822UM\n-3122GI'), ['7g7f', '3c3d', '8h2b+', '3a2b']);
});

test('CSA all remaining pieces uses actual board and hand counts without putting a king in hand', () => {
  const imported = parseRecordText('P+59OU\nP-51OU\nP+00AL\n+');
  const root = createPosition(imported.book.root);
  assert.equal(root.hands.b.P, 18);
  assert.equal(root.hands.b.B, 2);
  assert.equal(root.hands.b.K, 0);
  assert.throws(() => parseRecordText('P+59OU00AL\nP-51OU\n+'), /最後/);
});

test('CSA program annotations and notes attach to the correct positions', () => {
  const imported = parseRecordText("V3.0\n$NOTE:初期局面\\n覚え書き\nPI\n+\n'*根のメモ\n+7776FU\n'** 50 -3334FU #123\n'*この局面,のメモ\n-3334FU\n'*次の局面");
  const a = imported.book.edges[imported.book.root][0].to;
  const b = imported.book.edges[a][0].to;
  assert.equal(imported.book.nodes[imported.book.root].comment, '初期局面\n覚え書き\n根のメモ');
  assert.equal(imported.book.nodes[a].comment, 'この局面,のメモ');
  assert.equal(imported.book.nodes[a].score, 50);
  assert.equal(imported.book.nodes[b].comment, '次の局面');
  assert(imported.warnings.some(message => message.includes('読み筋')));
});

test('CSA rejects malformed setups, moves, incomplete records and multiple games atomically', () => {
  for (const source of [
    'PI', 'PI\n+7776FU', 'PI\n+\n+7775FU', 'PI\n+\n-7776FU',
    'PI\n+\n+7776FU\n-3334HI', 'PI\n+\n+7776FU\nGARBAGE',
    'PI\n+\n+7776FU\n%TORYO\n-3334FU', 'PI\n+\n/\nPI\n+',
    'P1-KY\n+', 'P+59OU59KI\n+', 'P+00OU\n+', 'P+00TO\n+',
    'PI\nP1-KY-KE-GI-KI-OU-KI-GI-KE-KY\n+', 'PI\nP+00FU\n+',
    'PI\n+\n+0055TO', 'PI\n+\nT4', 'PI\n+\n%MATTA', 'V99.0\nPI\n+',
    'PI\n+\n+7776FU\nT1.1234', 'PI\n+\n+7776FU\nT1\nT2',
    'PI\n+\n+7776FU\nN-後手',
  ]) assert.throws(() => parseRecordText(source), undefined, source);
});

test('empty, shared URLs, arbitrary prose, JSON and control characters are rejected', () => {
  for (const text of ['', '  \n ', null, 'これは棋譜ではありません', 'メモ：指し手がありません',
    '* コメントだけ', '# 将棋ウォーズ', '{}', '1 ７六歩(77)\0']) {
    assert.throws(() => parseRecordText(text));
  }
  for (const text of ['https://shogiwars.heroz.jp/games/example',
    '将棋ウォーズ棋譜(山田 対 佐藤) https://example.com/record #shogiwars',
    'URL：https://example.com/record']) {
    assert.throws(() => parseRecordText(text), /URLだけ/);
  }
});

test('20 MB size bound rejects before attempting to parse', () => {
  assert.throws(() => parseRecordText('▲７六歩' + ' '.repeat(20 * 1024 * 1024)), /20 MB/);
});

test('transposed CSA move sequences use the shared canonical position identity', () => {
  const a = parseRecordText('PI\n+\n+7776FU\n-3334FU\n+2726FU\n-8384FU');
  const b = parseRecordText('PI\n+\n+2726FU\n-8384FU\n+7776FU\n-3334FU');
  let finalA = a.book.root, finalB = b.book.root;
  for (let n = 0; n < 4; n++) { finalA = a.book.edges[finalA][0].to; finalB = b.book.edges[finalB][0].to; }
  assert.equal(finalA, finalB);
  assert.equal(a.book.root, positionKey(createPosition(START_SFEN)));
});
