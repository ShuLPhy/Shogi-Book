import { createPosition, parseUSI, formatMove } from './engine.js';

// P identifiers remain internal to the edge audit; only real forks are numbered in exports.
const idFor = value => `P${String(value).padStart(4, '0')}`;
const PATH_LIMIT = 8;
const scoreText = score => score === null || score === undefined ? '' : `評価 ${score > 0 ? '+' : ''}${score}`;
const letterFor = value => {
  let label = '';
  for (let n = value; n > 0; n = Math.floor((n - 1) / 26)) label = String.fromCharCode(65 + (n - 1) % 26) + label;
  return label;
};

const flowContext = row => ({
  branchDepth: row.branchDepth,
  branchPath: row.branchPath,
  startsBranch: row.startsBranch,
  sourceBranchId: row.sourceBranchId,
  sourceIsLast: row.sourceIsLast,
  sourceChildIndex: row.sourceChildIndex,
});

/**
 * Group uninterrupted moves without losing the edge rows used for auditing.
 * Notes and labelled junctions end a group, so their position stays unambiguous.
 */
function buildFlow(rows) {
  const flow = [];
  const root = rows[0];
  const addJunction = row => {
    if (row.reference || !row.positionLabel) return;
    flow.push({
      type: row.branchId === null ? 'anchor' : 'branch',
      nodeKey: row.key, row, label: row.positionLabel,
      branchId: row.branchId, anchorId: row.anchorId, choiceCount: row.choiceCount,
      comment: '', score: null, ...flowContext(row), startsBranch: false,
    });
  };
  flow.push({
    type: 'root', nodeKey: root.key, row: root, label: '開始局面',
    comment: root.comment, score: root.score, turn: root.turn,
    positionLabel: root.positionLabel, ...flowContext(root),
  });
  addJunction(root);

  let sequence = null;
  const finish = () => {
    if (!sequence) return;
    flow.push(sequence);
    addJunction(sequence.moves.at(-1));
    sequence = null;
  };
  for (const row of rows.slice(1)) {
    if (sequence && (row.startsBranch || sequence.nodeKey !== row.fromKey)) finish();
    if (!sequence) sequence = {
      type: 'sequence', fromKey: row.fromKey, moves: [],
      ...flowContext(row),
    };
    sequence.moves.push(row);
    Object.assign(sequence, {
      nodeKey: row.key, comment: row.comment, score: row.score, turn: row.turn,
      positionLabel: row.positionLabel,
      reference: row.reference, cycle: row.cycle, referenceLabel: row.referenceLabel,
    });
    if (row.comment || row.positionLabel || row.reference) finish();
  }
  finish();
  return flow;
}

/**
 * Expand every reachable position once and include every outgoing edge once.
 * Visible numbers identify forks only. A short letter marks a non-fork target
 * when a transposition or cycle needs a reference back to its first occurrence.
 */
export function buildGraphReport(book, { root = book?.root, includeComments = true, includeScores = true } = {}) {
  if (!book || !book.nodes?.[root] || !book.edges) throw new Error('出力する開始局面が見つかりません。');
  const ids = new Map([[root, idFor(1)]]);
  const positions = new Map();
  const branchIds = new Map();
  const referenceTargets = new Map();
  const active = new Set([root]);
  const rows = [];
  const edgesAt = key => {
    const edges = book.edges[key] || [];
    if (!Array.isArray(edges)) throw new Error('定跡の指し手一覧が不正です。');
    return edges;
  };
  const branchFor = key => {
    if (edgesAt(key).length < 2) return null;
    if (!branchIds.has(key)) branchIds.set(key, branchIds.size + 1);
    return branchIds.get(key);
  };
  const getPosition = key => {
    if (!book.nodes[key]) throw new Error('定跡の行き先に存在しない局面があります。');
    if (!positions.has(key)) positions.set(key, createPosition(book.nodes[key].sfen));
    return positions.get(key);
  };
  const metadata = (key, reference) => ({
    comment: includeComments && !reference ? String(book.nodes[key].comment || '') : '',
    score: includeScores && typeof book.nodes[key].score === 'number' ? book.nodes[key].score : null,
    turn: getPosition(key).turn,
  });
  const rootContext = { branchDepth: 0, branchPath: [], startsBranch: false, sourceBranchId: null, sourceIsLast: true, sourceChildIndex: null };
  rows.push({
    type: 'root', key: root, id: idFor(1), depth: 0, label: '開始局面',
    ancestorContinuations: [], reference: false, cycle: false,
    branchId: branchFor(root), choiceCount: edgesAt(root).length,
    ...rootContext, ...metadata(root, false),
  });
  const stack = [{ key: root, index: 0, depth: 0, ...rootContext }];
  let merges = 0;
  let cycles = 0;
  let edgeCount = 0;
  let maxDepth = 0;
  let maxBranchDepth = 0;
  while (stack.length) {
    const frame = stack.at(-1);
    const edges = edgesAt(frame.key);
    if (frame.index >= edges.length) { stack.pop(); active.delete(frame.key); continue; }
    const index = frame.index++;
    const edge = edges[index];
    if (!edge || !book.nodes[edge.to]) throw new Error('定跡に存在しない行き先があります。');
    const move = parseUSI(edge.usi);
    if (!move) throw new Error('定跡に読み取れない指し手があります。');
    const reference = ids.has(edge.to);
    const cycle = reference && active.has(edge.to);
    if (!reference) ids.set(edge.to, idFor(ids.size + 1));
    const depth = frame.depth + 1;
    const isLast = index === edges.length - 1;
    const startsBranch = edges.length > 1;
    const sourceBranchId = startsBranch ? branchIds.get(frame.key) : frame.sourceBranchId;
    const branchDepth = frame.branchDepth + Number(startsBranch);
    // Bounded display paths avoid quadratic storage for deeply nested forks.
    const branchPath = startsBranch && frame.branchPath.length < PATH_LIMIT
      ? [...frame.branchPath, { branchId: sourceBranchId, isLast, childIndex: index }]
      : frame.branchPath;
    const context = {
      branchDepth, branchPath, startsBranch, sourceBranchId,
      sourceIsLast: startsBranch ? isLast : frame.sourceIsLast,
      sourceChildIndex: startsBranch ? index : frame.sourceChildIndex,
    };
    maxDepth = Math.max(maxDepth, depth);
    maxBranchDepth = Math.max(maxBranchDepth, branchDepth);
    edgeCount++;
    if (cycle) cycles++;
    else if (reference) merges++;
    if (reference) {
      const target = referenceTargets.get(edge.to) || { merge: false, cycle: false };
      target[cycle ? 'cycle' : 'merge'] = true;
      referenceTargets.set(edge.to, target);
    }
    rows.push({
      type: 'edge', number: edgeCount, from: ids.get(frame.key), fromKey: frame.key,
      to: ids.get(edge.to), key: edge.to, id: ids.get(edge.to), usi: edge.usi,
      // "同" depends on a particular route; spell out destinations at transpositions.
      label: formatMove(getPosition(frame.key), move, null), depth,
      ancestorContinuations: stack.slice(1, 9).map(ancestor => ancestor.continues),
      childIndex: index, isLast, reference, cycle,
      branchId: branchFor(edge.to), choiceCount: edgesAt(edge.to).length,
      ...context, ...metadata(edge.to, reference),
    });
    if (!reference) {
      active.add(edge.to);
      stack.push({ key: edge.to, index: 0, depth, continues: !isLast, ...context });
    }
  }

  const anchors = new Map();
  for (const key of ids.keys()) {
    if (!referenceTargets.has(key) || branchIds.has(key)) continue;
    const id = letterFor(anchors.size + 1);
    const kind = referenceTargets.get(key).merge ? '合流' : '接続';
    anchors.set(key, { id, key, kind, label: `${kind}${id}` });
  }
  for (const row of rows) {
    const anchor = anchors.get(row.key);
    row.anchorId = anchor?.id || null;
    row.positionLabel = row.branchId === null ? anchor?.label || null : `分岐${row.branchId}`;
    row.referenceLabel = row.reference ? row.positionLabel : null;
  }
  return {
    title: String(book.title || '定跡'), root, rootId: idFor(1), rootSFEN: book.nodes[root].sfen,
    scope: root === book.root ? '定跡全体' : '選択した局面以降', rows,
    flow: buildFlow(rows),
    branchLabels: [...branchIds].map(([key, id]) => ({ key, id, label: `分岐${id}` })),
    anchors: [...anchors.values()],
    stats: { nodes: ids.size, edges: edgeCount, merges, cycles, branches: branchIds.size, maxDepth, maxBranchDepth },
  };
}

function displayedPath(entry) {
  if (entry.branchDepth <= PATH_LIMIT) return entry.branchPath;
  return [...entry.branchPath.slice(0, PATH_LIMIT - 1), {
    branchId: entry.sourceBranchId, isLast: entry.sourceIsLast, childIndex: entry.sourceChildIndex,
  }];
}
const columnWidth = text => Array.from(text).reduce((width, char) => width + (/^[\x00-\x7f\u2500-\u257f→↪]$/.test(char) ? 1 : 2), 0);

export function exportGraphText(book, options = {}) {
  const report = buildGraphReport(book, options);
  const { stats } = report;
  const lines = [
    `定跡帳：${report.title}`, `出力範囲：${report.scope}`,
    `${stats.nodes} 局面 / ${stats.edges} 指し手 / ${stats.branches} 分岐点`,
    ...(stats.merges || stats.cycles ? [`合流参照 ${stats.merges} / 循環参照 ${stats.cycles}`] : []),
    `開始局面SFEN：${report.rootSFEN}`, '',
  ];
  for (const entry of report.flow) {
    const path = displayedPath(entry);
    const through = path.map(choice => choice.isLast ? '   ' : '│  ').join('');
    if (entry.type === 'root') {
      lines.push(`開始局面（${entry.turn === 'b' ? '先手番' : '後手番'}）${entry.score === null ? '' : `  ${scoreText(entry.score)}`}`);
    } else if (entry.type === 'branch' || entry.type === 'anchor') {
      lines.push(`${through}${entry.type === 'branch' ? `【${entry.label}】` : `〈${entry.label}〉`}`);
    } else {
      const arm = path.length ? path.slice(0, -1).map(choice => choice.isLast ? '   ' : '│  ').join('') + (path.at(-1).isLast ? '└─ ' : '├─ ') : '';
      const prefix = entry.startsBranch ? arm : through + (entry.moves[0].depth > 1 ? '→ ' : '');
      const continuationPrefix = `${through}→ `;
      const tokens = entry.moves.map(move => `${move.label}${move.score === null ? '' : `（${scoreText(move.score)}）`}`);
      if (entry.reference) tokens[tokens.length - 1] += ` ↪ ${entry.referenceLabel}${entry.cycle ? '（循環）' : ''}`;
      let line = prefix;
      let hasMove = false;
      if (entry.branchDepth > PATH_LIMIT && entry.startsBranch) line += `［分岐${entry.sourceBranchId}から］`;
      for (const token of tokens) {
        const addition = `${hasMove ? ' → ' : ''}${token}`;
        if (hasMove && columnWidth(line + addition) > 96) {
          lines.push(line);
          line = continuationPrefix + token;
        } else line += addition;
        hasMove = true;
      }
      lines.push(line);
    }
    if (entry.comment) {
      lines.push(`${through}  メモ：`);
      for (const line of entry.comment.replace(/\r\n|\r/g, '\n').split('\n')) lines.push(`${through}  ${line}`);
    }
  }
  return { text: `${lines.join('\n')}\n`, stats: { ...stats } };
}
