import test from 'node:test';
import assert from 'node:assert/strict';
import { START_SFEN } from '../dist/js/engine.js';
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
  assert.match(exported.text, /P0001 → P0002\s+▲７六歩/);
  assert.match(exported.text, /P0002 → P0003\s+△３四歩/);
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
  const plan = layoutGraphReport(report);
  assert(plan.pages.length >= 3);
  const allText = plan.pages.flatMap(page => page.ops.filter(op => op.type === 'text').map(op => op.text));
  assert(allText.join('').includes('最後の確認文字列END😀'));
  const paragraphChars = allText.filter(text => text.includes('長い') || text.includes('注釈') || text.includes('全て') || text.includes('確認')).join('');
  assert(paragraphChars.length > 1000);
  const fullBody = allText.join('');
  assert.equal((fullBody.match(/保持/g) || []).length, 240);
  assert(plan.pages.slice(1).some(page => page.ops.some(op => op.type === 'text' && op.text.includes('メモ（続き）'))));
  for (const page of plan.pages) {
    for (const op of page.ops.filter(op => op.type === 'text')) {
      assert(op.y >= plan.margin, 'text does not leave the top margin');
      assert(op.y + op.fontSize < plan.pageHeight - 70, `text does not leave the page: ${op.text}`);
      const width = Array.from(op.text).reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? op.fontSize * 0.56 : op.fontSize), 0);
      assert(op.x + width <= plan.pageWidth - plan.margin + 1, `text does not overflow horizontally: ${op.text}`);
    }
  }
});

test('deep indentation is bounded while source/target identifiers and depth remain visible', () => {
  const report = buildGraphReport(book());
  report.stats = { ...report.stats, nodes: 41, edges: 40, maxDepth: 40 };
  for (let n = 1; n <= 40; n++) {
    const to = `P${String(n + 1).padStart(4, '0')}`;
    report.rows.push({ type: 'edge', from: `P${String(n).padStart(4, '0')}`, to, id: to, key: `node${n}`, depth: n, label: '▲７六歩', isLast: true, reference: false, cycle: false, comment: '', score: null, turn: 'w' });
  }
  const plan = layoutGraphReport(report);
  const edgeTexts = plan.pages.flatMap(page => page.ops.filter(op => op.type === 'text' && op.text.includes('→')));
  assert(edgeTexts.some(op => op.text.includes('P0040 → P0041')));
  assert(edgeTexts.some(op => op.text.includes('深さ 40')));
  assert(edgeTexts.every(op => op.x < 250));
});

test('isolated root positions export as a valid one-page report', () => {
  const target = book();
  const report = buildGraphReport(target);
  assert.equal(report.stats.nodes, 1);
  assert.equal(report.stats.edges, 0);
  const plan = layoutGraphReport(report);
  assert.equal(plan.pages.length, 1);
  assert(plan.pages[0].ops.some(op => op.type === 'board'));
  assert(exportGraphText(target).text.includes('P0001'));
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
  assert.match(text, /^├─ P0001 → P0002/m);
  assert.match(text, /^│  └─ P0002 → P0003/m);
  assert.match(text, /^│     コメントの横でも祖先の枝線は途切れません。/m);
  assert.match(text, /^└─ P0001 → /m);
  const plan = layoutGraphReport(report);
  const lines = plan.pages.flatMap(page => page.ops.filter(op => op.type === 'line'));
  const stem = lines.find(op => op.treeRole === 'ancestor' && op.edgeNumber === descendant.number && op.treeColumn === 0);
  assert(stem && stem.y2 - stem.y1 >= 60, 'the ancestor stem continues alongside both the heading and its note');
  const firstBranch = lines.find(op => op.treeRole === 'branch' && op.edgeNumber === rootEdges[0].number);
  const lastBranch = lines.find(op => op.treeRole === 'branch' && op.edgeNumber === rootEdges[1].number);
  assert(firstBranch.y2 - firstBranch.y1 > lastBranch.y2 - lastBranch.y1, '├ keeps its lower stem while └ ends at the junction');
});

test('the complete 14-position demo fits one page without orphaning its final branch', () => {
  const { library, bookId } = createDemoLibrary();
  const report = buildGraphReport(library.books.find(item => item.id === bookId));
  assert.equal(report.stats.nodes, 14);
  assert.equal(report.stats.edges, 15);
  const plan = layoutGraphReport(report);
  assert.equal(plan.pages.length, 1);
  const text = plan.pages[0].ops.filter(op => op.type === 'text');
  assert(text.some(op => op.text.startsWith('P0014 → P0005')));
  assert.equal(text.at(-1).text, '評価 0');
  assert(text.at(-1).y + text.at(-1).fontSize < plan.pageHeight - 92);
});
