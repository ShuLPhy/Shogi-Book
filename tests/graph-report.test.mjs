import test from 'node:test';
import assert from 'node:assert/strict';
import { createPosition, legalMoves, applyMove, positionKey } from '../dist/js/engine.js';
import { emptyLibrary, createBook, addMove, setNodeMeta } from '../dist/js/model.js';
import { buildGraphReport, exportGraphText } from '../dist/js/graph-report.js';

function book(sfen) { return createBook(emptyLibrary(), '分岐図の検証', null, sfen); }
function route(target, moves, start = target.root) {
  const path = [start];
  for (const move of moves) path.push(addMove(target, path.at(-1), move).to);
  return path;
}
function mergingBook() {
  const target = book();
  const first = route(target, ['7g7f', '3c3d', '2g2f', '8c8d']);
  const second = route(target, ['2g2f', '8c8d', '7g7f', '3c3d']);
  assert.equal(first.at(-1), second.at(-1));
  return { target, first, second, shared: first.at(-1) };
}
function sequences(report) { return report.flow.filter(entry => entry.type === 'sequence'); }
function exportedMoves(report) { return sequences(report).flatMap(entry => entry.moves); }
function assertEveryMovePreserved(report) {
  const identify = row => `${row.fromKey}\n${row.usi}\n${row.key}`;
  assert.deepEqual(exportedMoves(report).map(identify).sort(), report.rows.filter(row => row.type === 'edge').map(identify).sort());
}

test('only genuine forks receive consecutive numbers, scoped to the selected start', () => {
  const { target, shared } = mergingBook();
  route(target, ['2f2e'], shared);
  route(target, ['6i7h'], shared);
  const report = buildGraphReport(target);
  const forks = report.flow.filter(entry => entry.type === 'branch');
  assert.deepEqual(forks.map(entry => entry.nodeKey), [target.root, shared]);
  assert.deepEqual(forks.map(entry => entry.branchId), [1, 2]);
  for (const row of report.rows) {
    assert.equal(row.branchId !== null, (target.edges[row.key] || []).length > 1);
  }
  const reference = report.rows.find(row => row.reference && row.key === shared);
  assert.equal(reference.referenceLabel, forks[1].label, 'a merged fork reuses its branch label');
  assert.equal(report.flow.filter(entry => entry.type === 'anchor').length, 0, 'no second label is needed for a fork');
  const text = exportGraphText(target).text;
  assert.doesNotMatch(text, /\bP\d+\b/);
  assert.deepEqual([...new Set([...text.matchAll(/分岐(\d+)/g)].map(match => Number(match[1])))], [1, 2]);

  const partial = buildGraphReport(target, { root: shared });
  assert.deepEqual(partial.flow.filter(entry => entry.type === 'branch').map(entry => [entry.nodeKey, entry.branchId]), [[shared, 1]]);
  assert.equal(partial.flow.filter(entry => entry.type === 'anchor').length, 0);
  assertEveryMovePreserved(partial);
});

test('a long ordinary line is a single sequence without accumulating indentation or position numbers', () => {
  const target = book();
  let key = target.root;
  for (let count = 0; count < 40; count++) {
    const position = createPosition(target.nodes[key].sfen);
    const move = legalMoves(position).find(candidate => !target.nodes[positionKey(applyMove(position, candidate))]);
    assert(move, 'the fixture has an unvisited legal continuation');
    key = addMove(target, key, move).to;
  }
  const report = buildGraphReport(target);
  const lines = sequences(report);
  assert.equal(report.stats.edges, 40);
  assert.equal(report.stats.branches, 0);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].moves.length, 40);
  assert.equal(lines[0].branchDepth, 0);
  assert.deepEqual(lines[0].branchPath, []);
  assert.equal(report.flow.filter(entry => entry.type === 'branch' || entry.type === 'anchor').length, 0);
  assertEveryMovePreserved(report);
  assert.doesNotMatch(exportGraphText(target).text, /\bP\d+\b|分岐\d+/);
});

test('a nonfork merge has one alphabetic target label and a matching reference', () => {
  const { target, shared } = mergingBook();
  route(target, ['2f2e', '8d8e'], shared);
  const report = buildGraphReport(target);
  const anchors = report.flow.filter(entry => entry.type === 'anchor');
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].nodeKey, shared);
  assert.match(anchors[0].anchorId, /^[A-Z]+$/);
  assert.match(anchors[0].label, /^合流[A-Z]+$/);
  const reference = report.rows.find(row => row.reference);
  assert.equal(reference.referenceLabel, anchors[0].label);
  assert.equal(report.flow.filter(entry => entry.type === 'branch').length, 1, 'the join is not relabelled as a fork');
  const text = exportGraphText(target).text;
  assert(text.split(anchors[0].label).length >= 3, 'the anchor and the reference both appear in the output');
  assertEveryMovePreserved(report);

  const partial = buildGraphReport(target, { root: shared });
  assert.equal(partial.stats.branches, 0);
  assert.equal(partial.stats.merges, 0);
  assert.equal(partial.flow.filter(entry => entry.type === 'branch' || entry.type === 'anchor').length, 0, 'incoming routes outside the export scope do not create unused labels');
});

test('a single-line cycle terminates at a visible alphabetic anchor without inventing a fork', () => {
  const target = book('4k4/9/9/9/9/9/9/9/4K4 b - 1');
  route(target, ['5i6i', '5a6a', '6i5i', '6a5a']);
  const report = buildGraphReport(target);
  assert.equal(report.stats.nodes, 4);
  assert.equal(report.stats.edges, 4);
  assert.equal(report.stats.cycles, 1);
  assert.equal(report.stats.branches, 0);
  const anchors = report.flow.filter(entry => entry.type === 'anchor');
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].nodeKey, target.root);
  assert.match(anchors[0].anchorId, /^[A-Z]+$/);
  const returning = exportedMoves(report).find(row => row.cycle);
  assert.equal(returning.referenceLabel, anchors[0].label);
  assertEveryMovePreserved(report);
  const text = exportGraphText(target).text;
  assert.doesNotMatch(text, /\bP\d+\b|分岐\d+/);
  assert(text.includes(anchors[0].label));
  assert.match(text, /循環|戻る|戻り|↩/);
});

test('compression preserves annotations once and retains each move score, including zero', () => {
  const { target, first, shared } = mergingBook();
  const continuation = route(target, ['2f2e', '8d8e'], shared);
  const notes = ['開始局面の確認', '第一行\n\n第二行には絵文字😀', '合流先の共有メモ', '末尾の注意点'];
  const keys = [target.root, first[1], shared, continuation.at(-1)];
  const values = [0, -150, 250, 50];
  keys.forEach((key, index) => setNodeMeta(target, key, { comment: notes[index], score: values[index] }));
  const report = buildGraphReport(target);
  for (let index = 0; index < notes.length; index++) {
    const owners = report.flow.filter(entry => entry.comment === notes[index]);
    assert.equal(owners.length, 1, 'a note belongs to exactly one visible entry');
    assert.equal(owners[0].nodeKey, keys[index]);
    assert.equal(owners[0].score, values[index]);
  }
  for (const row of exportedMoves(report)) assert.equal(row.score, target.nodes[row.key].score);
  assertEveryMovePreserved(report);
  const text = exportGraphText(target).text;
  for (const note of notes) for (const line of note.split('\n').filter(Boolean)) assert.equal(text.split(line).length - 1, 1);
  for (const score of ['評価 0', '評価 -150', '評価 +250', '評価 +50']) assert(text.includes(score));
  const bare = buildGraphReport(target, { includeComments: false, includeScores: false });
  assert(bare.flow.every(entry => !entry.comment));
  assert(bare.rows.every(row => row.score === null));
  assertEveryMovePreserved(bare);
  const bareText = exportGraphText(target, { includeComments: false, includeScores: false }).text;
  assert(!bareText.includes('評価 '));
  for (const note of notes) assert(!bareText.includes(note.split('\n')[0]));
});
