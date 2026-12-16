import test from 'node:test';
import assert from 'node:assert/strict';
import { createPosition } from '../dist/js/engine.js';
import { exportKIF, parseKIF } from '../dist/js/kif.js';
import {
  emptyLibrary, createFolder, createBook, directoryItems, moveLibraryItem,
  moveFolder, moveBook, createBookFromPosition, addMove, setNodeMeta,
  incomingEdges, exportBook, importBookJSON, validateLibrary,
} from '../dist/js/model.js';

const entry = (kind, item) => ({ kind, id: item.id });
const names = (library, parentId = null) => directoryItems(library, parentId)
  .map(({ item }) => item.name ?? item.title);
const orders = (library, parentId = null) => directoryItems(library, parentId)
  .map(({ item }) => item.order);

function line(book, moves, start = book.root) {
  const path = [start];
  for (const move of moves) path.push(addMove(book, path.at(-1), move).to);
  return path;
}

test('legacy libraries retain original folder-then-book order on migration and backup restore', () => {
  const library = emptyLibrary();
  const first = createFolder(library, '先手');
  createBook(library, '序盤');
  createFolder(library, '後手');
  createBook(library, '終盤');
  createBook(library, '急戦', first.id);
  createFolder(library, '振り飛車', first.id);
  for (const item of [...library.folders, ...library.books]) delete item.order;
  const original = JSON.stringify(library);
  assert.deepEqual(names(library), ['先手', '後手', '序盤', '終盤']);
  const restored = validateLibrary(library);
  assert.equal(JSON.stringify(library), original, 'migration does not modify its input');
  assert.deepEqual(names(restored), ['先手', '後手', '序盤', '終盤']);
  assert.deepEqual(names(restored, first.id), ['振り飛車', '急戦']);
  assert.deepEqual(orders(restored), [0, 1, 2, 3]);
  assert.deepEqual(orders(restored, first.id), [0, 1]);
  assert.deepEqual(validateLibrary(JSON.stringify(restored)), restored);
});

test('books and folders reorder together, persist, and retain their identities and graph data', () => {
  const library = emptyLibrary();
  const first = createFolder(library, '先手');
  const early = createBook(library, '序盤');
  const second = createFolder(library, '後手');
  const late = createBook(library, '終盤');
  const move = addMove(early, early.root, '7g7f');
  setNodeMeta(early, move.to, { comment: '残すメモ' });
  const graph = structuredClone({ nodes: early.nodes, edges: early.edges });
  assert.deepEqual(names(library), ['先手', '序盤', '後手', '終盤']);
  assert.equal(moveLibraryItem(library, entry('book', late), {
    parentId: null, before: entry('folder', first),
  }), late);
  moveLibraryItem(library, entry('folder', second), { before: entry('book', early) });
  moveLibraryItem(library, entry('folder', first), { before: null });
  assert.deepEqual(names(library), ['終盤', '後手', '序盤', '先手']);
  assert.deepEqual(orders(library), [0, 1, 2, 3]);
  assert.deepEqual({ nodes: early.nodes, edges: early.edges }, graph);
  const restored = validateLibrary(JSON.stringify(library));
  assert.deepEqual(names(restored), names(library));
  assert.deepEqual(restored.books.map(book => book.id), library.books.map(book => book.id));
});

test('moves across folders insert at a chosen sibling and carry nested folders without disturbing contents', () => {
  const library = emptyLibrary();
  const first = createFolder(library, '先手');
  const second = createFolder(library, '後手');
  const nested = createFolder(library, '振り飛車', first.id);
  const own = createBook(library, '四間飛車', nested.id);
  const early = createBook(library, '急戦', first.id);
  const late = createBook(library, '持久戦', first.id);
  const target = createBook(library, '相振り', second.id);
  moveLibraryItem(library, entry('book', early), {
    parentId: second.id, before: entry('book', target),
  });
  assert.deepEqual(names(library, first.id), ['振り飛車', '持久戦']);
  assert.deepEqual(orders(library, first.id), [0, 1]);
  assert.deepEqual(names(library, second.id), ['急戦', '相振り']);
  moveFolder(library, nested.id, second.id);
  assert.deepEqual(names(library, second.id), ['急戦', '相振り', '振り飛車']);
  assert.equal(own.folderId, nested.id);
  moveBook(library, late.id, second.id);
  assert.deepEqual(names(library, first.id), []);
  assert.deepEqual(names(library, second.id), ['急戦', '相振り', '振り飛車', '持久戦']);
  const orderBefore = orders(library, second.id);
  moveBook(library, early.id, second.id);
  moveFolder(library, nested.id, second.id);
  assert.deepEqual(orders(library, second.id), orderBefore, 'settings save keeps sibling order');
  moveLibraryItem(library, entry('book', early), { parentId: null, before: entry('folder', second) });
  assert.deepEqual(names(library), ['先手', '急戦', '後手']);
  assert.doesNotThrow(() => validateLibrary(library));
});

test('invalid directory moves reject atomically, including cycles, duplicate names and foreign anchors', () => {
  const library = emptyLibrary();
  const first = createFolder(library, '先手');
  const child = createFolder(library, '四間飛車', first.id);
  const second = createFolder(library, '後手');
  createFolder(library, '四間飛車', second.id);
  const book = createBook(library, '基本形', first.id);
  const rejected = [
    () => moveLibraryItem(library, entry('folder', first), { parentId: child.id }),
    () => moveLibraryItem(library, entry('folder', first), { parentId: first.id }),
    () => moveLibraryItem(library, entry('folder', child), { parentId: second.id }),
    () => moveLibraryItem(library, entry('book', book), { before: entry('folder', child) }),
    () => moveLibraryItem(library, entry('book', book), { parentId: 'missing' }),
    () => moveLibraryItem(library, entry('book', book), { before: { kind: 'book', id: 'missing' } }),
    () => moveLibraryItem(library, { kind: 'unknown', id: book.id }),
  ];
  for (const operation of rejected) {
    const before = JSON.stringify(library);
    assert.throws(operation);
    assert.equal(JSON.stringify(library), before);
  }
  const before = JSON.stringify(library);
  moveLibraryItem(library, entry('book', book), { parentId: first.id, before: entry('book', book) });
  assert.equal(JSON.stringify(library), before, 'dropping before itself is a no-op');
});

test('new and imported items append after the chosen mixed order, while bad backup order is rejected', () => {
  const library = emptyLibrary();
  const folder = createFolder(library, '先手');
  const book = createBook(library, '基本形');
  moveLibraryItem(library, entry('book', book), { before: entry('folder', folder) });
  const imported = importBookJSON(exportBook(book));
  imported.title = '読み込んだ定跡';
  assert.equal(imported.order, undefined, 'a standalone book does not carry another folder’s rank');
  library.books.push(imported);
  createFolder(library, '後手');
  assert.deepEqual(names(library), ['基本形', '先手', '読み込んだ定跡', '後手']);
  assert.deepEqual(names(validateLibrary(library)), names(library));
  for (const bad of [-1, 0.5, '1', null, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = structuredClone(library);
    invalid.books[0].order = bad;
    assert.throws(() => validateLibrary(invalid), /並び順/);
    invalid.books[0].order = 0;
    invalid.folders[0].order = bad;
    assert.throws(() => validateLibrary(invalid), /並び順/);
  }
});

test('a new book can start at a captured, promoted position with independent metadata and no preceding moves', () => {
  const library = emptyLibrary();
  const source = createBook(library, '角交換');
  const path = line(source, ['7g7f', '3c3d', '8h2b+']);
  const key = path.at(-1);
  setNodeMeta(source, key, { comment: 'ここから研究する', score: 125, marked: true });
  line(source, ['3a2b', '7i7h'], key);
  const before = structuredClone(source);
  const folder = createFolder(library, '新しい研究');
  const copy = createBookFromPosition(library, source.id, key, '角交換から', folder.id);
  assert.notEqual(copy.id, source.id);
  assert.equal(copy.folderId, folder.id);
  assert.equal(copy.root, key);
  assert.deepEqual(Object.keys(copy.nodes), [key]);
  assert.deepEqual(copy.nodes[key], source.nodes[key]);
  assert.notEqual(copy.nodes[key], source.nodes[key]);
  assert.deepEqual(copy.edges, {});
  assert.deepEqual(source, before);
  const position = createPosition(copy.nodes[key].sfen);
  assert.equal(position.turn, 'w');
  assert.equal(position.hands.b.B, 1);
  assert(position.board.some(piece => piece?.kind === 'B' && piece.promoted));
  setNodeMeta(copy, key, { comment: '独立した研究', score: -50, marked: false });
  addMove(copy, key, '3a2b');
  assert.deepEqual(source, before);
  const roundtrip = parseKIF(exportKIF(copy).text).book;
  assert.equal(roundtrip.root, key);
  assert.deepEqual(roundtrip.edges, copy.edges);
  assert.equal(roundtrip.nodes[key].comment, '独立した研究');
  assert.equal(roundtrip.nodes[key].score, -50);
  assert.doesNotThrow(() => validateLibrary(library));
});

test('copying continuations includes every downstream branch and shared node without copying the prefix', () => {
  const library = emptyLibrary();
  const source = createBook(library, '手順前後');
  const prefix = line(source, ['7g7f', '3c3d']);
  const key = prefix.at(-1);
  const first = line(source, ['2g2f', '8c8d', '6g6f', '4c4d'], key);
  const second = line(source, ['6g6f', '4c4d', '2g2f', '8c8d'], key);
  const merge = first.at(-1);
  assert.equal(merge, second.at(-1));
  const end = line(source, ['2f2e', '8d8e'], merge).at(-1);
  line(source, ['1g1f'], merge);
  setNodeMeta(source, key, { comment: '開始局面', marked: true });
  setNodeMeta(source, merge, { comment: '合流後の研究', score: 200 });
  const before = structuredClone(source);
  const copy = createBookFromPosition(library, source.id, key, '途中からの全分岐', null, {
    includeContinuations: true,
  });
  assert.equal(copy.root, key);
  assert.equal(copy.nodes[source.root], undefined);
  assert.equal(copy.nodes[prefix[1]], undefined);
  assert.equal(Object.keys(copy.nodes).length, Object.keys(source.nodes).length - 2);
  assert.equal(incomingEdges(copy, merge).length, 2);
  assert.deepEqual(copy.nodes[merge], source.nodes[merge]);
  assert.deepEqual(copy.edges[key], source.edges[key]);
  assert(copy.nodes[end]);
  assert.notEqual(copy.edges[key], source.edges[key]);
  assert.notEqual(copy.edges[key][0], source.edges[key][0]);
  addMove(copy, merge, '9g9f');
  setNodeMeta(copy, merge, { comment: '独立して編集' });
  assert.deepEqual(source, before);
  const roundtrip = parseKIF(exportKIF(copy).text).book;
  assert.equal(roundtrip.root, key);
  assert.deepEqual(roundtrip.edges, copy.edges);
  assert.doesNotThrow(() => validateLibrary(library));
});

test('copying from the middle of a repetition terminates and preserves the reachable cycle', () => {
  const library = emptyLibrary();
  const source = createBook(library, '往復');
  const path = line(source, ['5i5h', '5a5b', '5h5i', '5b5a']);
  assert.equal(path.at(-1), source.root);
  const copy = createBookFromPosition(library, source.id, path[1], '途中からの往復', null, {
    includeContinuations: true,
  });
  assert.equal(copy.root, path[1]);
  assert.equal(Object.keys(copy.nodes).length, 4);
  assert.deepEqual(copy.edges, source.edges);
  assert.doesNotThrow(() => validateLibrary(library));
  const roundtrip = parseKIF(exportKIF(copy).text).book;
  assert.equal(roundtrip.root, copy.root);
  assert.deepEqual(roundtrip.edges, copy.edges);
});

test('invalid new-book requests do not leave partial books or modify source data', () => {
  const library = emptyLibrary();
  const source = createBook(library, '元の定跡');
  for (const operation of [
    () => createBookFromPosition(library, 'missing', source.root, '新規'),
    () => createBookFromPosition(library, source.id, 'missing', '新規'),
    () => createBookFromPosition(library, source.id, source.root, '新規', 'missing'),
    () => createBookFromPosition(library, source.id, source.root, '長'.repeat(201)),
    () => createBookFromPosition(library, source.id, source.root, '新規', null, { includeContinuations: 'yes' }),
  ]) {
    const before = JSON.stringify(library);
    assert.throws(operation);
    assert.equal(JSON.stringify(library), before);
  }
});
