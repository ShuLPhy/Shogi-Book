import test from 'node:test';
import assert from 'node:assert/strict';
import { START_SFEN, createPosition, toSFEN } from '../dist/js/engine.js';
import {
  emptyLibrary, createFolder, renameFolder, moveFolder, removeFolder,
  createBook, moveBook, addMove, setNodeMeta, incomingEdges, findPath,
  removeEdge, moveEdge, getCandidates, importBookJSON, exportBook,
  mergeBooks, validateLibrary,
} from '../dist/js/model.js';

function line(book, moves, start = book.root) {
  const path = [start];
  for (const move of moves) path.push(addMove(book, path.at(-1), move).to);
  return path;
}

function mergingBook() {
  const library = emptyLibrary();
  const book = createBook(library, '手順前後');
  const a = line(book, ['7g7f', '3c3d', '2g2f', '8c8d']);
  const merge = a.at(-1);
  setNodeMeta(book, merge, { comment: '共有する研究メモ', score: 150, marked: true });
  const continuation = line(book, ['2f2e', '8d8e'], merge);
  const b = line(book, ['2g2f', '8c8d', '7g7f', '3c3d']);
  return { library, book, a, b, merge, continuation };
}

test('transposition reuses one node, its metadata, and all its continuations', () => {
  const { book, a, b, merge, continuation } = mergingBook();
  assert.equal(a.at(-1), b.at(-1));
  assert.deepEqual(book.nodes[merge], {
    sfen: book.nodes[merge].sfen,
    comment: '共有する研究メモ', score: 150, marked: true,
  });
  assert.equal(book.edges[b.at(-1)][0].to, continuation[1]);
  const nodeCount = Object.keys(book.nodes).length;
  const again = addMove(book, b.at(-2), '3c3d');
  assert.deepEqual(again, { to: merge, createdNode: false, createdEdge: false });
  assert.equal(Object.keys(book.nodes).length, nodeCount);
  assert.equal(book.edges[b.at(-2)].length, 1);
});

test('every incoming branch has a selectable route back to its own predecessor', () => {
  const { book, a, b, merge } = mergingBook();
  const incoming = incomingEdges(book, merge);
  assert.equal(incoming.length, 2);
  assert.deepEqual(new Set(incoming.map(edge => edge.from)), new Set([a.at(-2), b.at(-2)]));
  for (const edge of incoming) {
    const route = findPath(book, edge.from, { avoid: merge });
    assert.equal(route[0], book.root);
    assert.equal(route.at(-1), edge.from);
    assert.equal(route.includes(merge), false);
    assert(book.edges[edge.from].some(move => move.usi === edge.usi && move.to === merge));
  }
  assert.equal(findPath(book, merge, { avoid: merge }), null);
  assert.equal(findPath(book, 'missing-position'), null);
});

test('deleting a pre-merge route preserves a position still reachable by another route', () => {
  const { book, a, b, merge, continuation } = mergingBook();
  const removed = removeEdge(book, book.root, '7g7f');
  assert.equal(removed.removedNodes, 3);
  assert.equal(removed.removedEdges, 4);
  assert.equal(book.nodes[a[1]], undefined);
  assert.deepEqual(findPath(book, merge), b);
  assert.equal(book.nodes[merge].comment, '共有する研究メモ');
  assert(book.nodes[continuation.at(-1)]);
  assert.equal(incomingEdges(book, merge).length, 1);
});

test('deleting a shared continuation removes it for all routes and prunes only unreachable data', () => {
  const { book, merge, continuation, a, b } = mergingBook();
  const removed = removeEdge(book, merge, '2f2e');
  assert.deepEqual(removed, { removedNodes: 2, removedEdges: 2 });
  assert(book.nodes[a.at(-2)]);
  assert(book.nodes[b.at(-2)]);
  assert(book.nodes[merge]);
  assert.equal(book.nodes[continuation.at(-1)], undefined);
  assert.equal(book.edges[merge], undefined);
  assert.deepEqual(removeEdge(book, merge, '2f2e'), { removedNodes: 0, removedEdges: 0 });
});

test('legal repetition is a finite graph and graph traversal does not loop', () => {
  const library = emptyLibrary();
  const book = createBook(library, '循環');
  const route = line(book, ['5i5h', '5a5b', '5h5i', '5b5a']);
  assert.equal(route.at(-1), book.root);
  assert.equal(Object.keys(book.nodes).length, 4);
  assert.deepEqual(findPath(book, book.root), [book.root]);
  assert.equal(incomingEdges(book, book.root).length, 1);
  setNodeMeta(book, book.root, { marked: true });
  assert.equal(getCandidates(library, { onlyMarked: true }).length, 1);
  assert.equal(getCandidates(library, { onlyMarked: true, minimumPly: 4 }).length, 0);
  assert.doesNotThrow(() => validateLibrary(library));
  assert.deepEqual(removeEdge(book, book.root, '5i5h'), { removedNodes: 3, removedEdges: 4 });
  assert.equal(Object.keys(book.nodes).length, 1);
});

test('marked quiz candidates are unique positions and use shortest depth and requested side', () => {
  const { library, book, merge, continuation } = mergingBook();
  setNodeMeta(book, continuation.at(-1), { marked: true });
  const candidates = getCandidates(library, { onlyMarked: true });
  assert.equal(candidates.length, 1, 'a marked terminal position has no question');
  assert.equal(candidates[0].key, merge);
  assert.equal(candidates[0].ply, 4);
  assert.equal(candidates[0].path.length, 5);
  assert.equal(getCandidates(library, { onlyMarked: true, side: 'b', minimumPly: 4 }).length, 1);
  assert.equal(getCandidates(library, { onlyMarked: true, side: 'w' }).length, 0);
  assert.equal(getCandidates(library, { onlyMarked: true, minimumPly: 5 }).length, 0);
  assert.equal(getCandidates(library, { bookIds: [] }).length, 0);
  assert.equal(getCandidates(library, { bookIds: [book.id], onlyMarked: true }).length, 1);
});

test('candidate order can change without changing shared positions', () => {
  const library = emptyLibrary();
  const book = createBook(library, '順序');
  const first = addMove(book, book.root, '7g7f');
  const second = addMove(book, book.root, '2g2f');
  assert.equal(moveEdge(book, book.root, '2g2f', -1), true);
  assert.deepEqual(book.edges[book.root].map(edge => edge.to), [second.to, first.to]);
  assert.equal(moveEdge(book, book.root, '2g2f', -1), false);
  assert.equal(moveEdge(book, book.root, '2g2f', 'down'), true);
  assert.equal(Object.keys(book.nodes).length, 3);
});

test('nested folders support moving books and prevent cycles, ambiguity, and nonempty deletion', () => {
  const library = emptyLibrary();
  const first = createFolder(library, '先手');
  const fourth = createFolder(library, '四間飛車', first.id);
  const opposing = createFolder(library, '対抗系', fourth.id);
  const other = createFolder(library, '後手');
  const book = createBook(library, '基本形', opposing.id);
  assert.throws(() => moveFolder(library, first.id, opposing.id), /子フォルダ/);
  assert.equal(first.parentId, null);
  assert.throws(() => createFolder(library, '四間飛車', first.id), /同じ名前/);
  assert.throws(() => renameFolder(library, other.id, '先手'), /同じ名前/);
  assert.throws(() => removeFolder(library, opposing.id), /定跡または子フォルダ/);
  assert.throws(() => createFolder(library, '先手/四間飛車'), /階層/);
  assert.equal(moveBook(library, book.id, other.id).folderId, other.id);
  assert.equal(moveFolder(library, fourth.id, other.id).parentId, other.id);
  removeFolder(library, opposing.id);
  renameFolder(library, fourth.id, '振り飛車');
  assert.equal(fourth.name, '振り飛車');
  assert.doesNotThrow(() => validateLibrary(library));
});

test('legacy v1 JSON imports as an independent book with new quiz flags', () => {
  const { book, merge } = mergingBook();
  const legacy = {
    version: 1,
    title: '自分の定跡',
    nodes: Object.fromEntries(Object.entries(book.nodes).map(([key, node]) => [key, {
      sfen: node.sfen, comment: node.comment, score: node.score,
    }])),
    edges: structuredClone(book.edges),
  };
  const imported = importBookJSON(JSON.stringify(legacy));
  assert.notEqual(imported.id, book.id);
  assert.equal(imported.folderId, null);
  assert.equal(imported.nodes[merge].comment, '共有する研究メモ');
  assert.equal(imported.nodes[merge].score, 150);
  assert.equal(imported.nodes[merge].marked, false);
  assert.equal(incomingEdges(imported, merge).length, 2);
});

test('v2 single-book and full-library backups preserve graph annotations and folder hierarchy', () => {
  const { library, book, merge } = mergingBook();
  const folder = createFolder(library, '先手');
  moveBook(library, book.id, folder.id);
  const single = exportBook(book);
  const imported = importBookJSON(single);
  assert.notEqual(imported.id, book.id);
  assert.equal(imported.folderId, null);
  assert.equal(imported.nodes[merge].marked, true);
  assert.equal(imported.nodes[merge].score, 150);
  single.book.nodes[merge].comment = '外部で変更';
  assert.equal(book.nodes[merge].comment, '共有する研究メモ');
  const restored = validateLibrary(JSON.stringify(library));
  assert.equal(restored.books[0].id, book.id);
  assert.equal(restored.books[0].folderId, folder.id);
  assert.equal(restored.folders[0].name, '先手');
  assert.equal(restored.books[0].nodes[merge].marked, true);
  restored.books[0].nodes[merge].comment = '復元後の変更';
  assert.equal(book.nodes[merge].comment, '共有する研究メモ');
});

test('JSON validation rejects malformed position keys, illegal and duplicate edges, and unreachable nodes', () => {
  const { book } = mergingBook();
  let invalid = exportBook(book);
  invalid.book.nodes.bad = structuredClone(book.nodes[book.root]);
  assert.throws(() => importBookJSON(invalid), /局面キー/);
  invalid = exportBook(book);
  invalid.book.edges[book.root][0].usi = '7g7e';
  assert.throws(() => importBookJSON(invalid), /つながり/);
  invalid = exportBook(book);
  invalid.book.edges[book.root].push(structuredClone(invalid.book.edges[book.root][0]));
  assert.throws(() => importBookJSON(invalid), /重複/);
  invalid = exportBook(book);
  invalid.book.edges = {};
  assert.throws(() => importBookJSON(invalid), /到達できない/);
  invalid = exportBook(book);
  invalid.book.nodes[book.root].score = '100';
  assert.throws(() => importBookJSON(invalid), /評価値/);
  assert.throws(() => importBookJSON({ format: 'unknown', version: 2 }), /対応していない/);
  assert.throws(() => importBookJSON('{broken json'), /JSON/);
});

test('whole-library validation rejects missing folders, duplicate identities, and cyclic folders', () => {
  const library = emptyLibrary();
  const a = createFolder(library, 'A');
  const b = createFolder(library, 'B', a.id);
  createBook(library, '定跡', b.id);
  const duplicate = structuredClone(library);
  duplicate.books.push(structuredClone(duplicate.books[0]));
  assert.throws(() => validateLibrary(duplicate), /ID.*重複/);
  const cycle = structuredClone(library);
  cycle.folders[0].parentId = b.id;
  assert.throws(() => validateLibrary(cycle), /循環/);
  const missing = structuredClone(library);
  missing.books[0].folderId = 'missing-folder';
  assert.throws(() => validateLibrary(missing), /保存先/);
  const missingParent = structuredClone(library);
  missingParent.folders[0].parentId = 'missing-parent';
  assert.throws(() => validateLibrary(missingParent), /親フォルダ/);
});

test('merging books unions moves and marks, preserves existing metadata, and is idempotent', () => {
  const target = createBook(emptyLibrary(), '既存');
  const source = createBook(emptyLibrary(), '追加');
  addMove(target, target.root, '7g7f');
  addMove(source, source.root, '2g2f');
  setNodeMeta(target, target.root, { score: 100 });
  setNodeMeta(source, source.root, { comment: '取り込むメモ', score: 200, marked: true });
  const stats = mergeBooks(target, source);
  assert.deepEqual(stats, { addedNodes: 1, addedEdges: 1, matchedNodes: 1, updatedNodes: 1 });
  assert.equal(target.nodes[target.root].score, 100);
  assert.equal(target.nodes[target.root].comment, '取り込むメモ');
  assert.equal(target.nodes[target.root].marked, true);
  assert.deepEqual(target.edges[target.root].map(edge => edge.usi), ['7g7f', '2g2f']);
  assert.deepEqual(mergeBooks(target, source), { addedNodes: 0, addedEdges: 0, matchedNodes: 2, updatedNodes: 0 });
  mergeBooks(target, source, { metadata: 'incoming' });
  assert.equal(target.nodes[target.root].score, 200);
});

test('custom starting positions survive backup and cannot be merged with a different root', () => {
  const customPosition = createPosition(START_SFEN);
  customPosition.turn = 'w';
  const custom = createBook(emptyLibrary(), '後手番開始', null, toSFEN(customPosition));
  const imported = importBookJSON(exportBook(custom));
  assert.equal(imported.root, custom.root);
  assert.equal(createPosition(imported.nodes[imported.root].sfen).turn, 'w');
  const normal = createBook(emptyLibrary(), '平手');
  const before = JSON.stringify(normal);
  assert.throws(() => mergeBooks(normal, custom), /開始局面/);
  assert.equal(JSON.stringify(normal), before);
});

test('bad moves and invalid metadata never mutate an existing book', () => {
  const book = createBook(emptyLibrary(), '検証');
  const before = JSON.stringify(book);
  assert.throws(() => addMove(book, book.root, '7g7e'), /指せない/);
  assert.throws(() => addMove(book, book.root, 'not-a-move'), /形式/);
  assert.throws(() => setNodeMeta(book, book.root, { score: Infinity }), /評価値/);
  assert.throws(() => setNodeMeta(book, book.root, { marked: 'yes' }), /チェック/);
  assert.equal(JSON.stringify(book), before);
});
