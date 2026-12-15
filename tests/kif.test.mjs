import test from 'node:test';
import assert from 'node:assert/strict';
import { START_SFEN, createPosition, positionKey, applyMove, parseUSI, squareFromCoord } from '../dist/js/engine.js';
import { emptyLibrary, createBook, addMove, setNodeMeta } from '../dist/js/model.js';
import { decodeKif, encodeKif, parseKIF, exportKIF } from '../dist/js/kif.js';

function book(sfen = START_SFEN) { return createBook(emptyLibrary(), '変化と合流', null, sfen); }
function route(target, moves, start = target.root) {
  const path = [start];
  for (const move of moves) path.push(addMove(target, path[path.length - 1], move).to);
  return path;
}
function edges(target) {
  return Object.entries(target.edges).flatMap(([from, next]) => next.map(edge => `${from} / ${edge.usi} / ${edge.to}`)).sort();
}
function sameGraph(a, b) {
  assert.equal(a.root, b.root);
  assert.deepEqual(Object.keys(a.nodes).sort(), Object.keys(b.nodes).sort());
  assert.deepEqual(edges(a), edges(b));
}

test('UTF-8 and Shift_JIS decode without corruption; encoder rejects lossy conversions', () => {
  const text = '表題：四間飛車の基本形\r\n手合割：平手\r\n1 ７六歩(77)\r\n';
  const utf8 = encodeKif(text, 'utf-8');
  assert.equal(decodeKif(utf8), text);
  const sjis = encodeKif(text);
  assert.equal(new TextDecoder('shift_jis', { fatal: true }).decode(sjis), text);
  assert.equal(decodeKif(sjis.buffer), text);
  const subarray = new Uint8Array(sjis.length + 4);
  subarray.set(sjis, 2);
  assert.equal(decodeKif(subarray.subarray(2, -2)), text);
  assert.throws(() => encodeKif(`${text}😀`), /UTF-8/);
  assert.throws(() => decodeKif(Uint8Array.of(0x81)), /文字コード/);
  assert.throws(() => decodeKif(Uint8Array.of(0)), /不正な文字/);
});

test('the official KIF example imports times and terminal lines without inventing moves', () => {
  const result = parseKIF(`開始日時：1999/07/15(木) 19:07:12
手合割：平手
先手：先手の対局者名
後手：後手の対局者名
手数----指手---------消費時間--
1 ７六歩(77) ( 0:16/00:00:16)
2 ３四歩(33) ( 0:00/00:00:00)
3 中断 ( 0:03/ 0:00:19)
`);
  const expected = book();
  route(expected, ['7g7f', '3c3d']);
  sameGraph(expected, result.book);
  assert.equal(result.moveCount, 2);
  assert.equal(result.variationCount, 0);
  assert(result.warnings.some(message => message.includes('終局結果')));
});

test('multiple branches, nested branches and transpositions survive a full export/import', () => {
  const target = book();
  const a = route(target, ['7g7f', '3c3d', '2g2f', '8c8d', '2f2e', '8d8e']);
  const b = route(target, ['2g2f', '8c8d', '7g7f', '3c3d']);
  assert.equal(a[4], b[4]);
  route(target, ['6i7h', '8d8e'], a[4]);
  route(target, ['7i6h', '8c8d'], a[2]);
  setNodeMeta(target, a[4], { comment: '手順前後で合流します。\nどちらから来ても同じ局面。', score: 150, marked: true });
  setNodeMeta(target, target.root, { comment: '初期局面のメモ' });
  const exported = exportKIF(target);
  assert(exported.text.includes('変化：'));
  assert.equal(exported.warnings.length, 0);
  const imported = parseKIF(exported.text);
  sameGraph(target, imported.book);
  assert.equal(imported.book.nodes[a[4]].comment, target.nodes[a[4]].comment);
  assert.equal(imported.book.nodes[a[4]].score, 150);
  assert.equal(imported.book.nodes[target.root].comment, '初期局面のメモ');
  assert.equal(imported.book.nodes[a[4]].marked, false, 'quiz marks belong to the lossless JSON format');
  assert.equal(imported.warnings.length, 0);
});

test('same-square notation, captures and promotion are parsed', () => {
  const input = `手合割：平手
1 ▲７六歩(77)
2 △３四歩(33)
3 ▲２二角成(88)
4 △同　銀(31)
`;
  const target = book();
  route(target, ['7g7f', '3c3d', '8h2b+', '3a2b']);
  const result = parseKIF(input);
  sameGraph(target, result.book);
  sameGraph(target, parseKIF(exportKIF(target).text).book);
});

test('full-width move numbers, coordinates and parentheses are accepted', () => {
  const parsed = parseKIF('手合割：平手\r１　７六歩（７７）\r２　３四歩（３３）\r');
  assert.equal(parsed.moveCount, 2);
});

test('explicit non-promotion and all promotion branches roundtrip from a diagram', () => {
  const target = book('4k4/9/4P4/9/9/9/9/9/4K4 b - 1');
  route(target, ['5c5b']);
  route(target, ['5c5b+']);
  const exported = exportKIF(target);
  assert(exported.text.includes('手合割：その他'));
  assert(!exported.text.includes('不成'), 'canonical KIF omits 不成 and includes the origin');
  sameGraph(target, parseKIF(exported.text).book);
  sameGraph(target, parseKIF(exported.text.replace('５二歩(53)', '５二歩不成(53)')).book);
});

test('drops and both sides of arbitrary positions roundtrip with hand diagrams', () => {
  const target = book('4k4/9/9/9/9/9/9/9/4K4 b 2Pgs 1');
  route(target, ['P*7f', 'G*6d']);
  sameGraph(target, parseKIF(exportKIF(target).text).book);
  const source = exportKIF(target).text.replace('歩2', '歩二').replace('７六歩打', '７六歩打(00)');
  sameGraph(target, parseKIF(source).book);
});

test('relative moves without origins are resolved by legal pieces', () => {
  const target = book('4k4/9/9/9/9/9/9/9/3GKG3 b - 1');
  route(target, ['4i5h']);
  const source = exportKIF(target).text.replace('５八金(49)', '５八金右');
  sameGraph(target, parseKIF(source).book);
  assert.throws(() => parseKIF(source.replace('５八金右', '５八金')), /一つに決め/);
});

test('handicap definitions use the upper side to move and preserve setup', () => {
  const list = ['香落ち', '右香落ち', '角落ち', '飛車落ち', '飛香落ち', '二枚落ち', '三枚落ち', '四枚落ち', '五枚落ち', '左五枚落ち', '六枚落ち', '左七枚落ち', '右七枚落ち', '八枚落ち', '十枚落ち'];
  for (const handicap of list) {
    const imported = parseKIF(`手合割：${handicap}\n1 ３四歩(33)\n`);
    assert.equal(createPosition(imported.book.nodes[imported.book.root].sfen).turn, 'w');
    const exported = exportKIF(imported.book);
    assert(exported.text.includes(`手合割：${handicap}`));
    sameGraph(imported.book, parseKIF(exported.text).book);
  }
  const rightFive = parseKIF('手合割：五枚落ち').book;
  assert.equal(createPosition(rightFive.nodes[rightFive.root].sfen).board[squareFromCoord(8, 1)], null);
  assert.throws(() => parseKIF('手合割：その他\n1 ７六歩(77)'), /盤面図/);
  assert.throws(() => parseKIF('手合割：架空の駒落ち\n1 ７六歩(77)'), /未対応/);
});

test('a cycle is finite and all its edges are restored', () => {
  const target = book('4k4/9/9/9/9/9/9/9/4K4 b - 1');
  const cyc = route(target, ['5i6i', '5a6a', '6i5i', '6a5a']);
  assert.equal(cyc[4], target.root);
  route(target, ['5i4i']);
  const exported = exportKIF(target);
  assert(exported.text.length < 3000);
  assert(exported.warnings.some(message => message.includes('循環')));
  sameGraph(target, parseKIF(exported.text).book);
});

test('selected path export excludes other branches and rejects disconnected paths', () => {
  const target = book();
  const a = route(target, ['7g7f', '3c3d', '2g2f']);
  route(target, ['2g2f', '8c8d']);
  const expected = book();
  route(expected, ['7g7f', '3c3d', '2g2f']);
  sameGraph(expected, parseKIF(exportKIF(target, { mode: 'line', path: a }).text).book);
  assert.throws(() => exportKIF(target, { mode: 'line', path: [a[1], a[2]] }), /開始局面/);
  assert.throws(() => exportKIF(target, { mode: 'line', path: [a[0], a[2]] }), /登録されていない/);
});

test('export cap announces a partial export, never a complete one', () => {
  const target = book();
  route(target, ['7g7f', '3c3d', '2g2f']);
  const exported = exportKIF(target, { maxLines: 1 });
  assert(exported.warnings.some(message => message.includes('すべての変化を書き出せていません')));
  assert.equal(parseKIF(exported.text).moveCount, 1);
});

test('invalid moves, malformed diagrams, turn mismatches and step gaps reject the entire file', () => {
  for (const input of [
    '手合割：平手\n1 ７五歩(77)',
    '手合割：平手\n1 △７六歩(77)',
    '手合割：平手\n2 ７六歩(77)',
    '手合割：平手\n1 同歩(77)',
    '手合割：平手\n1 ７六歩(77)GARBAGE',
    '手合割：平手\n変化：99手\n99 ７六歩(77)',
    '手合割：その他\n| ・ ・ ・ ・ ・ ・ ・ ・ ・|一\n1 ７六歩(77)',
    '手合割：平手\n1 投了\n2 ７六歩(77)',
    '{"nodes":{}}',
  ]) assert.throws(() => parseKIF(input), undefined, input);
});

test('a bare move list and a header-only empty book both import', () => {
  assert.equal(parseKIF('1 ７六歩(77)\n2 ３四歩(33)').moveCount, 2);
  const parsed = parseKIF('表題：未入力の定跡\n手合割：平手\n');
  assert.equal(parsed.book.title, '未入力の定跡');
  assert.equal(Object.keys(parsed.book.nodes).length, 1);
  sameGraph(parsed.book, parseKIF(exportKIF(parsed.book).text).book);
});
