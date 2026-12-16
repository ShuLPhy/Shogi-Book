import test from 'node:test';
import assert from 'node:assert/strict';
import { START_SFEN, createPosition, legalMoves, applyMove, positionKey } from '../dist/js/engine.js';
import { emptyLibrary, createBook, addMove, setNodeMeta } from '../dist/js/model.js';
import { buildGraphReport, exportGraphText, layoutGraphReport } from '../dist/js/graph-export.js';
import { createDemoLibrary } from '../dist/js/seed.js';

function book(sfen = START_SFEN) { return createBook(emptyLibrary(), '四間飛車の定跡帳', null, sfen); }
function route(target, moves, start = target.root) {
  const path = [start];
  for (const move of moves) path.push(addMove(target, path[path.length - 1], move).to);
  return path;
}
function edgeIDs(target) {
  return Object.entries(target.edges).flatMap(([from, edges]) => edges.map(edge => `${from}\n${edge.usi}\n${edge.to}`)).sort();
}
const measureText = (text, size) => Array.from(text).reduce((width, char) => width + (char.charCodeAt(0) < 128 ? size * 0.56 : size), 0);
function textOps(plan, role) {
  return plan.pages.flatMap(page => page.ops.filter(op => op.type === 'text' && (!role || op.role === role)));
}
function assertTextInsidePages(plan) {
  for (const page of plan.pages) {
    for (const op of page.ops.filter(op => op.type === 'text')) {
      assert(op.y >= plan.margin, 'text does not leave the top margin');
      assert(op.y + op.fontSize < plan.pageHeight - 70, `text does not leave the page: ${op.text}`);
      assert(op.x + measureText(op.text, op.fontSize) <= plan.pageWidth - plan.margin + 1, `text does not overflow horizontally: ${op.text}`);
    }
  }
}
function deepBook(withForks = false) {
  const target = book();
  let key = target.root;
  for (let count = 0; count < 40; count++) {
    const position = createPosition(target.nodes[key].sfen);
    const choices = legalMoves(position).filter(move => !target.nodes[positionKey(applyMove(position, move))]);
    assert(choices.length >= (withForks ? 2 : 1), 'the fixture has enough unvisited legal continuations');
    const next = addMove(target, key, choices[0]);
    if (withForks) addMove(target, key, choices[1]);
    key = next.to;
  }
  return target;
}

test('every graph edge appears once even when two routes merge and then branch', () => {
  const target = book();
  const a = route(target, ['7g7f', '3c3d', '2g2f', '8c8d']);
  const b = route(target, ['2g2f', '8c8d', '7g7f', '3c3d']);
  assert.equal(a[4], b[4]);
  route(target, ['2f2e'], a[4]);
  route(target, ['6i7h'], a[4]);
  setNodeMeta(target, a[4], { comment: '合流点のメモ', score: 150 });
  const report = buildGraphReport(target);
  assert.equal(report.stats.nodes, Object.keys(target.nodes).length);
  assert.equal(report.stats.edges, edgeIDs(target).length);
  const exportedIDs = report.rows.filter(row => row.type === 'edge').map(row => `${row.fromKey}\n${row.usi}\n${row.key}`).sort();
  assert.deepEqual(exportedIDs, edgeIDs(target));
  assert.equal(report.stats.merges, 1);
  assert.equal(report.stats.cycles, 0);
  assert.equal(report.stats.branches, 2);
  assert.equal(report.rows.filter(row => row.comment === '合流点のメモ').length, 1);
  const shared = report.rows.filter(row => row.key === a[4]);
  assert.equal(shared.length, 2);
  assert.equal(shared[0].id, shared[1].id);
  assert.equal(shared.filter(row => row.reference).length, 1);
});

test('a cycle remains finite and an outgoing branch after the cycle is not lost', () => {
  const target = book('4k4/9/9/9/9/9/9/9/4K4 b - 1');
  route(target, ['5i6i', '5a6a', '6i5i', '6a5a']);
  route(target, ['5i4i']);
  const report = buildGraphReport(target);
  assert.equal(report.stats.nodes, 5);
  assert.equal(report.stats.edges, 5);
  assert.equal(report.rows.length, 6);
  assert.equal(report.stats.cycles, 1);
  assert.equal(report.rows.find(row => row.cycle).to, report.rootId);
  assert(report.rows.some(row => row.usi === '5i4i'));
});

test('a chosen start exports exactly its reachable continuation graph', () => {
  const target = book();
  const a = route(target, ['7g7f', '3c3d', '2g2f', '8c8d', '2f2e']);
  route(target, ['6i7h'], a[4]);
  route(target, ['2g2f', '8c8d']);
  const report = buildGraphReport(target, { root: a[4] });
  assert.equal(report.scope, '選択した局面以降');
  assert.equal(report.stats.nodes, 3);
  assert.equal(report.stats.edges, 2);
  assert.equal(report.rows[0].key, a[4]);
  assert.equal(report.rows[0].id, 'P0001');
  assert.deepEqual(report.rows.slice(1).map(row => row.usi).sort(), ['2f2e', '6i7h']);
});

test('text contains exact move relations and full multiline notes; metadata options work', () => {
  const target = book();
  const path = route(target, ['7g7f', '3c3d']);
  const note = '第一行を確認\n\n第二行には絵文字😀と括弧（重要）。\n最後の行';
  setNodeMeta(target, path[1], { comment: note, score: -150 });
  const exported = exportGraphText(target);
  assert.equal(exported.stats.edges, 2);
  assert.doesNotMatch(exported.text, /\bP\d+\b/);
  assert.match(exported.text, /▲７六歩[\s\S]*△３四歩/);
  for (const line of note.split('\n').filter(Boolean)) assert(exported.text.includes(line));
  assert(exported.text.includes('評価 -150'));
  const bare = exportGraphText(target, { includeComments: false, includeScores: false });
  assert(!bare.text.includes('第一行を確認'));
  assert(!bare.text.includes('評価 -150'));
});

test('long notes span pages without losing characters or overflowing a page', () => {
  const target = book();
  const path = route(target, ['7g7f']);
  const paragraph = '長い注釈を改ページしながら全て保持するための確認です。';
  const note = `${paragraph.repeat(240)}\n最後の確認文字列END😀`;
  setNodeMeta(target, path[1], { comment: note });
  const report = buildGraphReport(target);
  const plan = layoutGraphReport(report, { measureText });
  assert(plan.pages.length >= 3);
  const noteText = textOps(plan, 'note').filter(op => op.nodeKey === path[1]).map(op => op.text).join('');
  assert.equal(noteText, note.replace(/\n/g, ''), 'every note character survives wrapping and pagination exactly once');
  assert(plan.pages.slice(1).some(page => page.ops.some(op => op.type === 'text' && op.role === 'continuation')));
  assert.doesNotMatch(textOps(plan).map(op => op.text).join('\n'), /\bP\d+\b/);
  assertTextInsidePages(plan);
});

test('a long straight line wraps to the same left position without a staircase of move depths', () => {
  const report = buildGraphReport(deepBook());
  const plan = layoutGraphReport(report, { measureText });
  const moves = textOps(plan, 'move');
  assert.equal(new Set(moves.map(op => op.edgeNumber)).size, 40);
  assert.equal(textOps(plan, 'branch').length, 0);
  const rowStarts = [];
  for (const page of plan.pages) {
    const byLine = new Map();
    for (const op of page.ops.filter(op => op.type === 'text' && op.role === 'move')) {
      byLine.set(op.y, Math.min(byLine.get(op.y) ?? Infinity, op.x));
    }
    rowStarts.push(...byLine.values());
  }
  assert(rowStarts.length > 1, 'the long line actually wraps');
  assert(rowStarts.every(x => Math.abs(x - rowStarts[0]) < 1), 'a continuation starts at the same x position');
  assertTextInsidePages(plan);
});

test('deeply nested forks keep all moves and readable branch headings within the page', () => {
  const report = buildGraphReport(deepBook(true));
  assert.equal(report.stats.branches, 40);
  const plan = layoutGraphReport(report, { measureText });
  const moves = textOps(plan, 'move');
  assert.equal(new Set(moves.map(op => op.edgeNumber)).size, 80);
  const visibleBranches = new Set(textOps(plan, 'branch').map(op => op.text).filter(text => /^分岐\d+$/.test(text)));
  assert.equal(visibleBranches.size, 40);
  assert.doesNotMatch(textOps(plan).map(op => op.text).join('\n'), /\bP\d+\b/);
  for (const page of plan.pages) {
    for (const branch of page.ops.filter(op => op.type === 'text' && op.role === 'branch' && /^分岐\d+$/.test(op.text))) {
      const id = Number(branch.text.replace('分岐', ''));
      assert(page.ops.some(op => op.type === 'text' && op.role === 'move' && op.sourceBranchId === id && op.y > branch.y), 'a branch heading is kept with its first candidate');
    }
  }
  assertTextInsidePages(plan);
});

test('isolated root positions export as a valid one-page report', () => {
  const target = book();
  const report = buildGraphReport(target);
  assert.equal(report.stats.nodes, 1);
  assert.equal(report.stats.edges, 0);
  const plan = layoutGraphReport(report);
  assert.equal(plan.pages.length, 1);
  assert(plan.pages[0].ops.some(op => op.type === 'board'));
  assert(exportGraphText(target).text.includes('開始局面'));
  assert.doesNotMatch(exportGraphText(target).text, /\bP\d+\b|分岐\d+/);
});

test('ancestor stems and sibling junctions show where branches continue', () => {
  const target = book();
  const first = route(target, ['7g7f', '3c3d', '2g2f']);
  route(target, ['2g2f', '8c8d']);
  setNodeMeta(target, first[2], { comment: 'コメントの横でも祖先の枝線は途切れません。' });
  const report = buildGraphReport(target);
  const rootEdges = report.rows.filter(row => row.type === 'edge' && row.depth === 1);
  assert.equal(rootEdges[0].isLast, false);
  assert.equal(rootEdges[1].isLast, true);
  const descendant = report.rows.find(row => row.key === first[2]);
  assert.deepEqual(descendant.ancestorContinuations, [true]);
  const text = exportGraphText(target).text;
  assert.match(text, /^├─\s*▲７六歩.*△３四歩/m);
  assert.match(text, /^│.*コメントの横でも祖先の枝線は途切れません。/m);
  assert.match(text, /^└─\s*▲２六歩/m);
  const plan = layoutGraphReport(report);
  const lines = plan.pages.flatMap(page => page.ops.filter(op => op.type === 'line'));
  const noteBottom = Math.max(...textOps(plan, 'note').filter(op => op.nodeKey === first[2]).map(op => op.y + op.fontSize));
  const stems = lines.filter(op => ['ancestor', 'branch'].includes(op.treeRole) && op.sourceBranchId === 1 && op.edgeNumbers?.includes(descendant.number));
  assert(stems.some(op => op.y2 >= noteBottom), 'the earlier branch stem continues alongside its annotation');
  const firstArm = lines.find(op => op.treeRole === 'arm' && op.edgeNumbers?.includes(rootEdges[0].number));
  const lastArm = lines.find(op => op.treeRole === 'arm' && op.edgeNumbers?.includes(rootEdges[1].number));
  assert(firstArm && lastArm);
  assert.equal(firstArm.x1, lastArm.x1, 'sibling branches share the same trunk');
  assert.equal(firstArm.x2, lastArm.x2);
  assert(firstArm.y1 < lastArm.y1);
});

test('a branch split across note pages keeps its source and its remaining sibling connected', () => {
  const target = book();
  const first = route(target, ['7g7f', '3c3d']);
  route(target, ['2g2f']);
  const note = '分岐の途中に長い研究メモがあっても残りの候補を見失わない。'.repeat(140);
  setNodeMeta(target, first[1], { comment: note });
  const report = buildGraphReport(target);
  const plan = layoutGraphReport(report, { measureText });
  assert(plan.pages.length > 1);
  const rootEdges = report.rows.filter(row => row.fromKey === target.root);
  const notePages = plan.pages.filter(page => page.ops.some(op => op.type === 'text' && op.role === 'note' && op.nodeKey === first[1]));
  assert(notePages.length > 1);
  for (const page of notePages) {
    assert(page.ops.some(op => op.type === 'line' && ['ancestor', 'branch'].includes(op.treeRole) && op.sourceBranchId === 1), 'the active ancestor stem survives each page break');
  }
  for (const page of notePages.slice(1)) {
    assert(page.ops.some(op => op.type === 'text' && op.role === 'continuation' && op.text.includes('分岐1')), 'continued notes identify the branch they belong to');
  }
  const lastSibling = textOps(plan, 'move').find(op => op.edgeNumber === rootEdges[1].number);
  assert(lastSibling, 'the second choice is not hidden by the long first choice');
  assert.equal(textOps(plan, 'note').filter(op => op.nodeKey === first[1]).map(op => op.text).join(''), note);
  assertTextInsidePages(plan);
});

test('the complete 14-position demo fits one page without orphaning its final branch', () => {
  const { library, bookId } = createDemoLibrary();
  const report = buildGraphReport(library.books.find(item => item.id === bookId));
  assert.equal(report.stats.nodes, 14);
  assert.equal(report.stats.edges, 15);
  const plan = layoutGraphReport(report);
  assert.equal(plan.pages.length, 1);
  const text = textOps(plan);
  const moves = textOps(plan, 'move');
  assert.deepEqual(new Set(moves.map(op => op.edgeNumber)), new Set(report.rows.filter(row => row.type === 'edge').map(row => row.number)));
  const finalEdge = report.rows.at(-1);
  assert(finalEdge.reference);
  assert(textOps(plan, 'reference').some(op => op.text.includes(finalEdge.referenceLabel)));
  assert(text.some(op => op.text === '評価 0'));
  assert.doesNotMatch(text.map(op => op.text).join('\n'), /\bP\d+\b/);
  assertTextInsidePages(plan);
});
