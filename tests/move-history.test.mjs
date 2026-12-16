import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLibrary, createBook, addMove, moveEdge, removeEdge,
} from '../dist/js/model.js';
import {
  buildMoveHistory, historyPathAt, historyBranchPath,
} from '../dist/js/move-history.js';

function line(book, moves, start = book.root) {
  const path = [start];
  for (const usi of moves) path.push(addMove(book, path.at(-1), usi).to);
  return path;
}

function bookWithMerges() {
  const book = createBook(emptyLibrary(), '手順一覧');
  const first = line(book, ['7g7f', '3c3d', '2g2f', '8c8d']);
  const second = line(book, ['2g2f', '8c8d', '7g7f', '3c3d']);
  const continuation = line(book, ['2f2e', '8d8e'], first.at(-1));
  return { book, first, second, continuation };
}

test('an empty opening has one selectable starting position', () => {
  const book = createBook(emptyLibrary(), '開始局面のみ');
  const history = buildMoveHistory(book, [book.root]);
  assert.deepEqual(history.keys, [book.root]);
  assert.equal(history.currentIndex, 0);
  assert.equal(history.rows.length, 1);
  assert.deepEqual(history.rows[0], {
    index: 0, key: book.root, from: null, edge: null, previousUSI: null,
    branchOptions: [], isBranch: false, isCurrent: true, isFuture: false, loopTo: null,
  });
  assert.deepEqual(historyPathAt(history, 0), [book.root]);
  assert.equal(history.cycle, null);
});

test('history includes the entire future line while identifying the current move', () => {
  const book = createBook(emptyLibrary(), '直線');
  const path = line(book, ['7g7f', '3c3d', '2g2f', '8c8d']);
  const history = buildMoveHistory(book, path.slice(0, 3));
  assert.deepEqual(history.keys, path);
  assert.equal(history.currentIndex, 2);
  assert.deepEqual(history.rows.filter(row => row.isCurrent).map(row => row.index), [2]);
  assert.deepEqual(history.rows.filter(row => row.isFuture).map(row => row.index), [3, 4]);
  assert.equal(history.rows[1].previousUSI, null);
  assert.equal(history.rows[2].previousUSI, '7g7f');
  assert.equal(history.rows[3].previousUSI, '3c3d');
  for (let index = 0; index < path.length; index++) {
    assert.deepEqual(historyPathAt(history, index), path.slice(0, index + 1));
  }
});

test('a transposition retains the actual approach instead of replacing it with the first route', () => {
  const { book, first, second, continuation } = bookWithMerges();
  assert.equal(first.at(-1), second.at(-1));
  const history = buildMoveHistory(book, second);
  assert.deepEqual(history.keys, [...second, ...continuation.slice(1)]);
  assert.deepEqual(historyPathAt(history, 3), second.slice(0, 4));
  assert.equal(history.currentIndex, 4);
  assert.equal(history.rows[1].edge.usi, '2g2f');
  assert.equal(history.rows[1].isBranch, true);
  assert.deepEqual(history.rows[1].branchOptions.map(edge => edge.usi), ['7g7f', '2g2f']);
  assert.equal(history.rows[4].isBranch, false, 'a merge alone does not invent outgoing choices');
});

test('branch markers refer to alternatives to that move, including future forks', () => {
  const book = createBook(emptyLibrary(), '途中分岐');
  const main = line(book, ['7g7f', '8c8d', '2g2f']);
  const variation = line(book, ['3c3d', '6g6f'], main[1]);
  const history = buildMoveHistory(book, [book.root]);
  assert.deepEqual(history.rows.filter(row => row.isBranch).map(row => row.index), [2]);
  assert.equal(history.rows[2].from, main[1]);
  assert.deepEqual(history.rows[2].branchOptions.map(edge => edge.usi), ['8c8d', '3c3d']);
  const chosen = historyBranchPath(book, history, 2, '3c3d');
  assert.deepEqual(chosen, [book.root, main[1], variation[1]]);
  assert.equal(moveEdge(book, main[1], '3c3d', 'up'), true);
  const switched = buildMoveHistory(book, chosen);
  assert.deepEqual(switched.keys, [book.root, ...variation]);
  assert.equal(switched.currentIndex, 2);
  assert.equal(switched.rows[3].isFuture, true);
});

test('switching a past fork uses its exact prefix and leaves the source book untouched', () => {
  const { book, first, second } = bookWithMerges();
  const before = structuredClone(book);
  const history = buildMoveHistory(book, second);
  assert.deepEqual(historyBranchPath(book, history, 1, '7g7f'), first.slice(0, 2));
  assert.deepEqual(book, before);
  // Reordering the preferred line affects only the future, never an actual past route.
  moveEdge(book, book.root, '2g2f', 'up');
  assert.deepEqual(buildMoveHistory(book, first).keys.slice(0, first.length), first);
  assert.equal(buildMoveHistory(book, [book.root]).rows[1].edge.usi, '2g2f');
  history.rows[1].branchOptions[0].usi = 'view-only';
  assert.equal(book.edges[book.root].some(edge => edge.usi === 'view-only'), false);
});

test('a cycle includes its closing move once and returns a finite navigable route', () => {
  const book = createBook(emptyLibrary(), '循環');
  const loop = line(book, ['5i5h', '5a5b', '5h5i', '5b5a']);
  assert.equal(loop.at(-1), book.root);
  const history = buildMoveHistory(book, [book.root]);
  assert.deepEqual(history.keys, loop);
  assert.deepEqual(history.cycle, { index: 4, toIndex: 0, key: book.root });
  assert.equal(history.rows[4].loopTo, 0);
  assert.deepEqual(historyPathAt(history, 4), loop);
});

test('actual repeated positions remain visible and only automatic continuation stops at a repeat', () => {
  const book = createBook(emptyLibrary(), '選択済みの循環');
  const loop = line(book, ['5i5h', '5a5b', '5h5i', '5b5a']);
  const actual = [...loop, loop[1], loop[2]];
  const history = buildMoveHistory(book, actual);
  assert.deepEqual(history.keys, [...actual, loop[3]]);
  assert.equal(history.currentIndex, 6);
  assert.equal(history.rows[4].loopTo, 0);
  assert.equal(history.rows[6].isCurrent, true);
  assert.deepEqual(history.cycle, { index: 7, toIndex: 3, key: loop[3] });
  assert.deepEqual(historyPathAt(history, 5), actual.slice(0, 6));
});

test('stale or malformed routes use the valid prefix and then the surviving main line', () => {
  const { book, first, second, continuation } = bookWithMerges();
  for (const path of [undefined, null, [], ['missing-root']]) {
    const history = buildMoveHistory(book, path);
    assert.equal(history.currentIndex, 0);
    assert.deepEqual(history.keys, [...first, ...continuation.slice(1)]);
  }
  const disconnected = buildMoveHistory(book, [book.root, first[1], second[1]]);
  assert.equal(disconnected.currentIndex, 1);
  assert.deepEqual(disconnected.keys, [...first, ...continuation.slice(1)]);
  const stale = buildMoveHistory(book, first);
  removeEdge(book, book.root, '7g7f');
  const recovered = buildMoveHistory(book, first);
  assert.equal(recovered.currentIndex, 0);
  assert.deepEqual(recovered.keys, [...second, ...continuation.slice(1)]);
  assert.throws(() => historyBranchPath(book, stale, 2, '3c3d'), /手順が変更/);
});

test('invalid selection indices and removed choices do not produce a navigation path', () => {
  const { book, first } = bookWithMerges();
  const history = buildMoveHistory(book, first);
  for (const index of [-1, 1.5, NaN, Infinity, history.keys.length]) {
    assert.throws(() => historyPathAt(history, index), /指定された手順/);
  }
  assert.throws(() => historyBranchPath(book, history, 0, '7g7f'), /開始局面/);
  assert.throws(() => historyBranchPath(book, history, 1, 'missing-move'), /指し手/);
  assert.throws(() => buildMoveHistory({ root: 'missing', nodes: {}, edges: {} }, []), /開始局面/);
});

test('very long lines are iterative and each row shares one history path', () => {
  const length = 12000;
  const book = { root: 'p0', nodes: {}, edges: {} };
  for (let index = 0; index <= length; index++) {
    const key = `p${index}`;
    book.nodes[key] = {};
    if (index < length) book.edges[key] = [{ usi: `move${index}`, to: `p${index + 1}` }];
  }
  const history = buildMoveHistory(book, ['p0']);
  assert.equal(history.keys.length, length + 1);
  assert.equal(history.rows.length, length + 1);
  assert.equal(history.rows.at(-1).key, `p${length}`);
  assert.equal(history.rows.some(row => Object.hasOwn(row, 'path')), false);
  assert.equal(history.cycle, null);
});
