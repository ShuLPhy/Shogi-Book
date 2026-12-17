import test from 'node:test';
import assert from 'node:assert/strict';
import { createPosition, squareFromCoord } from '../dist/js/engine.js';
import { incomingEdges, getCandidates, validateLibrary } from '../dist/js/model.js';
import { createDemoLibrary } from '../dist/js/seed.js';

function folderPath(library, folderId) {
  const path = [];
  let current = folderId;
  while (current !== null) {
    const folder = library.folders.find(item => item.id === current);
    assert(folder);
    path.unshift(folder.name);
    current = folder.parentId;
  }
  return path;
}

function follow(book, moves) {
  const path = [book.root];
  for (const usi of moves) {
    const edge = (book.edges[path.at(-1)] || []).find(item => item.usi === usi);
    assert(edge, `sample move ${usi} must be registered`);
    path.push(edge.to);
  }
  return path;
}

test('seed contains two small sample books in the requested folder hierarchy', () => {
  const { library, bookId, path } = createDemoLibrary();
  assert.equal(library.books.length, 2);
  const main = library.books.find(book => book.id === bookId);
  assert.equal(main.title, '四間飛車の基本形');
  assert.deepEqual(folderPath(library, main.folderId), ['自分の定跡', '先手', '四間飛車', '対抗系']);
  const exchange = library.books.find(book => book.id !== bookId);
  assert.equal(exchange.title, '角交換までの一例');
  assert.deepEqual(folderPath(library, exchange.folderId), ['自分の定跡', '先手', '相居飛車', '角換わり']);
  const personal = library.folders.find(folder => folder.name === '自分の定跡' && folder.parentId === null);
  assert(personal);
  assert(library.folders.some(folder => folder.name === '後手' && folder.parentId === personal.id));
  assert.equal(library.activeBookId, bookId);
  assert.equal(path.length, 5);
  assert.match(main.nodes[main.root].comment, /サンプル/);
  assert.match(exchange.nodes[exchange.root].comment, /サンプル/);
  assert(library.books.reduce((sum, book) => sum + Object.keys(book.nodes).length, 0) <= 40);
});

test('initial view is the fourth-ply transposition with two incoming and two outgoing choices', () => {
  const { library, bookId, path } = createDemoLibrary();
  const book = library.books.find(item => item.id === bookId);
  const current = path.at(-1);
  assert.equal(createPosition(book.nodes[current].sfen).turn, 'b');
  assert.equal(incomingEdges(book, current).length, 2);
  assert.deepEqual(new Set(book.edges[current].map(edge => edge.usi)), new Set(['2h6h', '7i7h']));
  assert.equal(book.nodes[current].marked, true);
  assert.equal(book.nodes[current].score, 0);
  assert.equal(book.nodes[current].comment,
    '△８四歩と△３四歩の手順前後で合流。▲６八飛と▲７八銀の進め方を登録したサンプルです。');
});

test('both fourth-file-rook samples remain legal and merge again after silver and rook moves', () => {
  const { library, bookId } = createDemoLibrary();
  assert.doesNotThrow(() => validateLibrary(library));
  const book = library.books.find(item => item.id === bookId);
  const a = follow(book, ['7g7f', '8c8d', '6g6f', '3c3d', '2h6h', '7a6b', '7i7h', '5a4b', '5i4h']);
  const b = follow(book, ['7g7f', '3c3d', '6g6f', '8c8d', '7i7h', '7a6b', '2h6h', '5a4b', '5i4h']);
  assert.equal(a[4], b[4]);
  assert.notEqual(a[5], b[5]);
  assert.equal(a[7], b[7]);
  assert.equal(a[9], b[9]);
  assert.equal(incomingEdges(book, a[7]).length, 2);
});

test('sample review checks produce six real questions, without marking terminal nodes', () => {
  const { library } = createDemoLibrary();
  const candidates = getCandidates(library, { onlyMarked: true });
  assert.equal(candidates.length, 6);
  for (const candidate of candidates) {
    const book = library.books.find(item => item.id === candidate.bookId);
    assert.equal(book.nodes[candidate.key].marked, true);
    assert(book.edges[candidate.key].length > 0);
  }
  const scores = library.books.flatMap(book => Object.values(book.nodes).filter(node => node.score !== null));
  assert.equal(scores.length, 1);
  assert.equal(scores[0].score, 0);
});

test('bishop exchange sample ends with each side holding a bishop and the black knight on 77', () => {
  const { library } = createDemoLibrary();
  const book = library.books.find(item => item.title === '角交換までの一例');
  const path = follow(book, ['7g7f', '3c3d', '2g2f', '8c8d', '2f2e', '8d8e', '8h7g', '2b7g+', '8i7g']);
  const end = createPosition(book.nodes[path.at(-1)].sfen);
  assert.equal(end.hands.b.B, 1);
  assert.equal(end.hands.w.B, 1);
  assert.deepEqual(end.board[squareFromCoord(7, 7)], { side: 'b', kind: 'N', promoted: false });
  assert.equal(end.turn, 'w');
});

test('each newly created demo is independent and survives full-backup normalization', () => {
  const first = createDemoLibrary();
  const second = createDemoLibrary();
  assert.notEqual(first.bookId, second.bookId);
  const original = second.library.books[0].nodes[second.path.at(-1)].comment;
  first.library.books[0].nodes[first.path.at(-1)].comment = 'changed';
  assert.equal(second.library.books[0].nodes[second.path.at(-1)].comment, original);
  const restored = validateLibrary(JSON.stringify(second.library));
  assert.equal(restored.books[0].nodes[second.path.at(-1)].comment, original);
  assert.equal(getCandidates(restored, { onlyMarked: true }).length, 6);
});
