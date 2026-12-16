import { createPosition } from './engine.js';

export const REPORT_COLORS = Object.freeze({
  ink: '#203248', muted: '#6b7d85', accent: '#276950', pale: '#edf5ef',
  rule: '#dce6e1', stem: '#63957c', arrow: '#94aaa0', note: '#f5f8f6',
});
const C = REPORT_COLORS;
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
const characters = text => segmenter ? [...segmenter.segment(text)].map(item => item.segment) : Array.from(text);
const scoreText = score => `評価 ${score > 0 ? '+' : ''}${score}`;

export function wrapText(text, width, fontSize, bold, measure) {
  const result = [];
  for (const paragraph of String(text).replace(/\r\n|\r/g, '\n').split('\n')) {
    if (!paragraph) { result.push(''); continue; }
    let line = '';
    for (const char of characters(paragraph)) {
      if (line && measure(line + char, fontSize, bold) > width) { result.push(line); line = char; }
      else line += char;
    }
    result.push(line);
  }
  return result;
}

/** Moves are laid out as indivisible tokens. Only actual forks add a tree column. */
export function layoutGraphReport(report, {
  pageWidth = 1240, pageHeight = 1754, margin = 64,
  measureText = (text, size) => Array.from(text).reduce((width, char) => width + (char.charCodeAt(0) < 128 ? size * 0.56 : size), 0),
} = {}) {
  if (pageWidth < 600 || pageHeight < 800 || margin < 24 || margin * 2 >= pageWidth - 240) throw new Error('PDFページサイズが小さすぎます。');
  if (!Array.isArray(report.flow)) throw new Error('出力する分岐図のデータが不正です。');
  const pages = [], bottom = pageHeight - 92, right = pageWidth - margin;
  const contentWidth = pageWidth - margin * 2, indent = 42, maxTreeDepth = 4;
  const rootPosition = createPosition(report.rootSFEN);
  const branchStarts = new Map();
  let page, y, activeEntry = null, span = null;
  const text = (value, x, top, fontSize = 23, color = C.ink, bold = false, extra = {}) => {
    page.ops.push({ type: 'text', text: value, x, y: top, fontSize, color, bold, ...extra });
  };
  const line = (x1, y1, x2, y2, color = C.stem, width = 2.4, extra = {}) => {
    page.ops.push({ type: 'line', x1, y1, x2, y2, color, width, ...extra });
  };
  const rect = (x, top, width, height, color, radius = 0) => page.ops.push({ type: 'rect', x, y: top, width, height, color, radius });
  const held = hand => ['R', 'B', 'G', 'S', 'N', 'L', 'P'].filter(kind => hand[kind]).map(kind => `${({R:'飛',B:'角',G:'金',S:'銀',N:'桂',L:'香',P:'歩'})[kind]}${hand[kind] > 1 ? hand[kind] : ''}`).join(' ') || 'なし';
  const newPage = () => {
    page = { ops: [] }; pages.push(page); y = margin;
    if (pages.length === 1) {
      const boardSize = 198, boardX = right - boardSize, boardY = margin + 22;
      const leftWidth = contentWidth - boardSize - 34;
      text('定跡の進行と分岐', margin, y, 17, C.accent, true, { role: 'heading' }); y += 31;
      for (const value of wrapText(report.title, leftWidth, 32, true, measureText)) { text(value, margin, y, 32, C.ink, true, { role: 'heading' }); y += 42; }
      y += 9;
      for (const value of wrapText(`${report.scope} · ${report.stats.nodes}局面 · ${report.stats.edges}手`, leftWidth, 18, false, measureText)) { text(value, margin, y, 18, C.muted, false, { role: 'heading' }); y += 27; }
      y += 13;
      text(`開始局面（${rootPosition.turn === 'b' ? '先手番' : '後手番'}）`, margin, y, 21, C.ink, true, { role: 'heading' }); y += 35;
      if (report.stats.merges || report.stats.cycles) {
        for (const value of wrapText('合流先・循環先は同じ見出しを参照', leftWidth, 17, false, measureText)) { text(value, margin, y, 17, C.muted, false, { role: 'heading' }); y += 25; }
      }
      page.ops.push({ type: 'board', position: rootPosition, x: boardX, y: boardY, size: boardSize });
      const captionLines = [`△ 持駒 ${held(rootPosition.hands.w)}`, `▲ 持駒 ${held(rootPosition.hands.b)}`].reduce((n, caption) => n + wrapText(caption, boardSize, 16, false, measureText).length, 0);
      y = Math.max(y + 12, boardY + boardSize + 9 + captionLines * 21 + 16);
    } else {
      for (const value of wrapText(report.title, contentWidth, 22, true, measureText)) { text(value, margin, y, 22, C.ink, true, { role: 'heading' }); y += 30; }
      text(`${report.scope} / 続き`, margin, y + 2, 17, C.muted, false, { role: 'heading' }); y += 35;
    }
    line(margin, y, right, y, C.rule, 1.5); y += 24;
  };
  // Deep forks restart as explicitly named sections rather than collapsing different trunks.
  const context = entry => {
    const detached = entry.branchDepth > maxTreeDepth || (entry.type === 'branch' && entry.branchDepth >= maxTreeDepth);
    const path = detached
      ? entry.type === 'branch' || !entry.sourceBranchId ? [] : [{ branchId: entry.sourceBranchId, isLast: entry.sourceIsLast, childIndex: entry.sourceChildIndex }]
      : entry.branchPath || [];
    return { path, detached, depth: path.length, x: margin + path.length * indent + 26 };
  };
  const metadata = entry => ({
    nodeKey: entry.nodeKey, sourceBranchId: entry.sourceBranchId,
    edgeNumber: entry.moves?.[0]?.number,
    edgeNumbers: entry.moves?.map(move => move.number) || [],
  });
  const finishSpan = end => {
    if (!span || !activeEntry) return;
    const { path, x } = context(activeEntry), originalPage = page;
    page = span.page;
    path.forEach((choice, index) => {
      const currentFork = activeEntry.startsBranch && index === path.length - 1;
      const top = span.start;
      const base = { ...metadata(activeEntry), sourceBranchId: choice.branchId, treeColumn: index };
      if (!choice.isLast) line(margin + index * indent + 16, top, margin + index * indent + 16, end, C.stem, 2.4, { ...base, treeRole: currentFork ? 'branch' : 'ancestor' });
      else if (currentFork && span.heading !== null) line(margin + index * indent + 16, top, margin + index * indent + 16, span.heading, C.stem, 2.4, { ...base, treeRole: 'branch' });
      if (currentFork && span.heading !== null) {
        const trunk = margin + index * indent + 16;
        line(trunk, span.heading, x - 8, span.heading, C.stem, 2.4, { ...base, treeRole: 'arm' });
      }
    });
    page = originalPage; span = null;
  };
  const continuation = (entry, what = '手順') => `${entry?.sourceBranchId ? `分岐${entry.sourceBranchId} · ` : ''}${what === 'メモ' ? `${entry?.moves?.at(-1)?.label || '開始局面'}の` : ''}${what}（続き）`;
  const ensure = (height, label = '') => {
    if (y + height <= bottom) return false;
    finishSpan(bottom);
    newPage();
    if (label) for (const value of wrapText(label, contentWidth, 18, true, measureText)) { text(value, margin, y, 18, C.accent, true, { role: 'continuation', nodeKey: activeEntry?.nodeKey, sourceBranchId: activeEntry?.sourceBranchId }); y += 29; }
    if (activeEntry) span = { page, start: y - 8, heading: null };
    return true;
  };
  const begin = entry => {
    activeEntry = entry;
    let start = y - 8;
    if (entry.startsBranch && entry.sourceChildIndex === 0) {
      const from = branchStarts.get(entry.sourceBranchId);
      if (from?.page === page) start = from.y;
    }
    span = { page, start, heading: null };
  };
  const end = () => { finishSpan(y - 8); activeEntry = null; };
  const arrow = (x1, x2, cy) => {
    line(x1, cy, x2, cy, C.arrow, 1.7, { treeRole: 'sequence' });
    line(x2 - 5, cy - 4, x2, cy, C.arrow, 1.7, { treeRole: 'sequence' });
    line(x2 - 5, cy + 4, x2, cy, C.arrow, 1.7, { treeRole: 'sequence' });
  };
  const sequenceLines = entry => {
    const width = right - context(entry).x;
    const tokens = entry.moves.map(move => {
      const name = wrapText(move.label, width, 24, true, measureText);
      const score = move.score === null ? null : scoreText(move.score);
      const scoreLines = score === null ? [] : wrapText(score, width, 17, false, measureText);
      const tokenWidth = Math.max(...name.map(s => measureText(s, 24, true)), ...scoreLines.map(s => measureText(s, 17, false)));
      return { move, name, scoreLines, width: Math.min(width, tokenWidth), height: name.length * 32 + scoreLines.length * 23 + 8 };
    });
    if (entry.reference) {
      const label = `${entry.referenceLabel}${entry.cycle ? 'へ戻る' : 'へ'}`;
      const name = wrapText(label, width, 20, true, measureText);
      tokens.push({ reference: true, name, width: Math.min(width, Math.max(...name.map(s => measureText(s, 20, true))) + 18), height: name.length * 28 + 12 });
    }
    const rows = []; let row = [], used = 0;
    for (const token of tokens) {
      if (row.length && used + 36 + token.width > width) { rows.push(row); row = []; used = 0; }
      used += (row.length ? 36 : 0) + token.width; row.push(token);
    }
    if (row.length) rows.push(row);
    return rows;
  };
  const drawNote = entry => {
    if (!entry.comment) return;
    const { x } = context(entry), width = right - x - 18;
    const rows = wrapText(entry.comment, width, 20, false, measureText);
    ensure(29, continuation(entry, 'メモ'));
    for (const value of rows) {
      ensure(29, continuation(entry, 'メモ'));
      rect(x - 6, y - 2, right - x + 6, 29, C.note);
      text(value, x + 3, y, 20, C.ink, false, { role: 'note', nodeKey: entry.nodeKey, sourceBranchId: entry.sourceBranchId });
      y += 29;
    }
    y += 8;
  };
  newPage();
  for (let index = 0; index < report.flow.length; index++) {
    const entry = report.flow[index], next = report.flow[index + 1], { x, depth, detached } = context(entry);
    if (entry.type === 'root') {
      begin(entry);
      if (entry.score !== null) { ensure(30, '開始局面（続き）'); text(scoreText(entry.score), x, y, 18, C.muted, false, { role: 'score', nodeKey: entry.nodeKey }); y += 30; }
      drawNote(entry); end();
      if (!report.stats.edges && !entry.comment) { ensure(32); text('登録された指し手はありません。', x, y, 20, C.muted); y += 32; }
      continue;
    }
    if (entry.type === 'branch' || entry.type === 'anchor') {
      const nextHeight = next?.type === 'sequence' ? Math.max(...sequenceLines(next)[0].map(token => token.height)) + (context(next).detached && next.startsBranch ? 26 : 0) : 40;
      const contextHeight = detached && entry.sourceBranchId ? 25 : 0;
      ensure(50 + contextHeight + nextHeight, continuation(entry));
      begin(entry);
      if (contextHeight) { text(`分岐${entry.sourceBranchId}から`, margin + 4, y, 16, C.muted, false, { role: 'continuation', sourceBranchId: entry.sourceBranchId }); y += contextHeight; }
      const left = margin + depth * indent + 4, isBranch = entry.type === 'branch';
      const fontSize = isBranch ? 20 : 18, badgeWidth = measureText(entry.label, fontSize, true) + 24;
      rect(left, y, badgeWidth, 34, isBranch ? C.accent : C.pale, 7);
      text(entry.label, left + 12, y + 6, fontSize, isBranch ? '#ffffff' : C.accent, true, { role: entry.type, nodeKey: entry.nodeKey, branchId: entry.branchId, anchorId: entry.anchorId });
      if (isBranch) branchStarts.set(entry.branchId, { page, y: y + 34 });
      y += 50; end(); continue;
    }
    const rows = sequenceLines(entry);
    ensure(Math.max(...rows[0].map(token => token.height)) + (detached && entry.startsBranch ? 26 : 0), continuation(entry));
    begin(entry);
    if (detached && entry.startsBranch) { text(`分岐${entry.sourceBranchId}から`, x, y, 16, C.muted, false, { role: 'continuation', sourceBranchId: entry.sourceBranchId }); y += 26; }
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const tokens = rows[rowIndex], height = Math.max(...tokens.map(token => token.height));
      ensure(height, continuation(entry));
      if (rowIndex === 0 && span) span.heading = y + 14;
      if (rowIndex > 0 || (!entry.startsBranch && entry.moves[0].depth > 1)) arrow(x - 23, x - 7, y + 14);
      let tokenX = x;
      for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex++) {
        const token = tokens[tokenIndex];
        if (tokenIndex) { arrow(tokenX - 28, tokenX - 8, y + 14); }
        if (token.reference) {
          rect(tokenX - 5, y - 2, token.width + 10, token.height - 2, C.pale, 5);
          token.name.forEach((value, i) => text(value, tokenX + 4, y + 3 + i * 28, 20, C.accent, true, { role: 'reference', nodeKey: entry.nodeKey, sourceBranchId: entry.sourceBranchId }));
        } else {
          const extra = { nodeKey: token.move.key, edgeNumber: token.move.number, sourceBranchId: token.move.sourceBranchId };
          token.name.forEach((value, i) => text(value, tokenX, y + i * 32, 24, C.ink, true, { ...extra, role: 'move' }));
          token.scoreLines.forEach((value, i) => text(value, tokenX, y + token.name.length * 32 + i * 23, 17, C.muted, false, { ...extra, role: 'score' }));
        }
        tokenX += token.width + 36;
      }
      y += height + 8;
    }
    drawNote(entry); y += 10; end();
  }
  return { pages, pageWidth, pageHeight, margin };
}
