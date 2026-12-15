import { createPosition, parseUSI, formatMove, squareToCoord } from './engine.js';

const COLORS = Object.freeze({ ink: '#203248', muted: '#64748b', accent: '#087f8c', pale: '#eef6f7', rule: '#d9e3e8' });
const FONT_FAMILY = '"Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Yu Gothic", "Meiryo", sans-serif';
const BASE_NAMES = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉' };
const PROMOTED_NAMES = { P: 'と', L: '杏', N: '圭', S: '全', B: '馬', R: '龍' };
const idFor = value => `P${String(value).padStart(4, '0')}`;
const scoreText = score => score === null || score === undefined ? '' : `評価 ${score > 0 ? '+' : ''}${score}`;
const treeAncestors = (row, visibleLevels) => Array.from(
  { length: Math.min(Math.max(0, row.depth - 1), visibleLevels - 1) },
  (_, index) => !!row.ancestorContinuations?.[index],
);

/**
 * Each reachable position is expanded once. Every outgoing edge is still listed,
 * including transpositions and cycles. References therefore cannot hide a branch.
 */
export function buildGraphReport(book, { root = book?.root, includeComments = true, includeScores = true } = {}) {
  if (!book || !book.nodes?.[root] || !book.edges) throw new Error('出力する開始局面が見つかりません。');
  const ids = new Map([[root, idFor(1)]]);
  const positions = new Map();
  const active = new Set([root]);
  const rows = [];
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
  rows.push({ type: 'root', key: root, id: idFor(1), depth: 0, label: '開始局面', ancestorContinuations: [], reference: false, cycle: false, ...metadata(root, false) });
  const stack = [{ key: root, index: 0, depth: 0 }];
  let merges = 0;
  let cycles = 0;
  let branches = 0;
  let edgeCount = 0;
  let maxDepth = 0;
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const edges = book.edges[frame.key] || [];
    if (!Array.isArray(edges)) throw new Error('定跡の指し手一覧が不正です。');
    if (frame.index === 0 && edges.length > 1) branches++;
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
    maxDepth = Math.max(maxDepth, depth);
    edgeCount++;
    if (cycle) cycles++;
    else if (reference) merges++;
    const isLast = index === edges.length - 1;
    rows.push({
      type: 'edge', number: edgeCount, from: ids.get(frame.key), fromKey: frame.key,
      to: ids.get(edge.to), key: edge.to, id: ids.get(edge.to), usi: edge.usi,
      // A full destination is unambiguous after a transposition; "同" depends on a particular route.
      label: formatMove(getPosition(frame.key), move, null), depth,
      // Only visible columns are retained, avoiding quadratic storage on very deep graphs.
      ancestorContinuations: stack.slice(1, 9).map(ancestor => ancestor.continues),
      childIndex: index, isLast, reference, cycle,
      ...metadata(edge.to, reference),
    });
    if (!reference) { active.add(edge.to); stack.push({ key: edge.to, index: 0, depth, continues: !isLast }); }
  }
  return {
    title: String(book.title || '定跡'), root, rootId: idFor(1), rootSFEN: book.nodes[root].sfen,
    scope: root === book.root ? '定跡全体' : '選択した局面以降', rows,
    stats: { nodes: ids.size, edges: edgeCount, merges, cycles, branches, maxDepth },
  };
}

export function exportGraphText(book, options = {}) {
  const report = buildGraphReport(book, options);
  const { stats } = report;
  const lines = [
    `定跡帳：${report.title}`, `出力範囲：${report.scope}`,
    `${stats.nodes} 局面 / ${stats.edges} 指し手 / ${stats.branches} 分岐点`,
    `合流参照 ${stats.merges} / 循環参照 ${stats.cycles}`,
    `開始局面SFEN：${report.rootSFEN}`, '',
    'P番号は局面を表します。各行に出発局面と行き先局面を記載しています。',
    '合流・循環の先は同じP番号を参照してください。全ての指し手を一度ずつ記載しています。', '',
  ];
  for (const row of report.rows) {
    const ancestors = row.type === 'root' ? '' : treeAncestors(row, 8).map(continues => continues ? '│  ' : '   ').join('');
    const notePrefix = row.type === 'root' ? '   ' : `${ancestors}${row.isLast ? '   ' : '│  '}`;
    let heading;
    if (row.type === 'root') heading = `${row.id} 開始局面（${row.turn === 'b' ? '先手番' : '後手番'}）`;
    else {
      const reference = row.cycle ? ' [循環：既出の局面を参照]' : row.reference ? ' [合流：既出の局面を参照]' : '';
      const depth = row.depth > 8 ? ` [深さ ${row.depth}]` : '';
      heading = `${ancestors}${row.isLast ? '└─' : '├─'} ${row.from} → ${row.to}  ${row.label}${reference}${depth}`;
    }
    if (row.score !== null) heading += `  ${scoreText(row.score)}`;
    lines.push(heading);
    if (row.comment) {
      lines.push(`${notePrefix}${row.id} メモ：`);
      for (const line of row.comment.replace(/\r\n|\r/g, '\n').split('\n')) lines.push(`${notePrefix}${line}`);
    }
  }
  return { text: `${lines.join('\n')}\n`, stats: { ...stats } };
}

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
function characters(text) { return segmenter ? [...segmenter.segment(text)].map(item => item.segment) : Array.from(text); }

function wrapText(text, width, fontSize, bold, measure) {
  const wrapped = [];
  for (const paragraph of String(text).replace(/\r\n|\r/g, '\n').split('\n')) {
    if (!paragraph) { wrapped.push(''); continue; }
    let current = '';
    for (const char of characters(paragraph)) {
      if (current && measure(current + char, fontSize, bold) > width) { wrapped.push(current); current = char; }
      else current += char;
    }
    wrapped.push(current);
  }
  return wrapped;
}

/** Pure layout planning is exported so pagination and long notes can be tested without a browser. */
export function layoutGraphReport(report, {
  pageWidth = 1240, pageHeight = 1754, margin = 64,
  measureText = (text, size) => Array.from(text).reduce((width, char) => width + (char.charCodeAt(0) < 128 ? size * 0.56 : size), 0),
} = {}) {
  if (pageWidth < 600 || pageHeight < 800) throw new Error('PDFページサイズが小さすぎます。');
  const pages = [];
  const bottom = pageHeight - 92;
  const contentWidth = pageWidth - margin * 2;
  let page;
  let y;
  let treeRow = null;
  let treeSegment = null;
  const textOp = (text, x, top, fontSize = 22, color = COLORS.ink, bold = false) => {
    page.ops.push({ type: 'text', text, x, y: top, fontSize, color, bold });
  };
  const newPage = () => {
    page = { ops: [] };
    pages.push(page);
    y = margin;
    if (pages.length === 1) {
      textOp('定跡の進行と分岐', margin, y, 19, COLORS.accent, true);
      y += 34;
      for (const line of wrapText(report.title, contentWidth, 34, true, measureText)) { textOp(line, margin, y, 34, COLORS.ink, true); y += 44; }
      y += 4;
      textOp(`${report.scope}　｜　${report.stats.nodes} 局面・${report.stats.edges} 指し手`, margin, y, 21, COLORS.muted);
      y += 42;
      page.ops.push({ type: 'line', x1: margin, y1: y, x2: pageWidth - margin, y2: y, color: COLORS.rule, width: 2 });
      y += 20;
      const boardSize = 252;
      const boardX = pageWidth - margin - boardSize;
      const rootPosition = createPosition(report.rootSFEN);
      page.ops.push({ type: 'board', position: rootPosition, x: boardX, y: y + 23, size: boardSize });
      textOp('開始局面 P0001', margin, y + 4, 23, COLORS.ink, true);
      const info = [
        `${createPosition(report.rootSFEN).turn === 'b' ? '▲ 先手番' : '△ 後手番'} からの進行`,
        `${report.stats.branches} 分岐点・合流参照 ${report.stats.merges}・循環参照 ${report.stats.cycles}`,
        'P番号は局面を表します。各行の「出発 → 行き先」で前後関係を確認できます。',
        '合流・循環は既出の局面番号を参照します。全ての指し手を一度ずつ記載しています。',
      ];
      let infoY = y + 46;
      const infoWidth = boardX - margin - 35;
      for (const paragraph of info) {
        for (const line of wrapText(paragraph, infoWidth, 20, false, measureText)) { textOp(line, margin, infoY, 20, COLORS.muted); infoY += 30; }
        infoY += 9;
      }
      const captionLines = [`△ 持駒 ${heldPieces(rootPosition.hands.w)}`, `▲ 持駒 ${heldPieces(rootPosition.hands.b)}`]
        .reduce((count, caption) => count + wrapText(caption, boardSize, 16, false, measureText).length, 0);
      y = Math.max(y + 23 + boardSize + 9 + captionLines * 21 + 12, infoY + 15);
    } else {
      let titleLines = wrapText(report.title, contentWidth, 22, true, measureText);
      for (const line of titleLines) { textOp(line, margin, y, 22, COLORS.ink, true); y += 30; }
      textOp(`${report.scope} / 続き`, margin, y + 3, 17, COLORS.muted);
      y += 43;
      page.ops.push({ type: 'line', x1: margin, y1: y, x2: pageWidth - margin, y2: y, color: COLORS.rule, width: 1 });
      y += 23;
    }
  };
  const finishTreeSpan = end => {
    if (!treeRow || !treeSegment) return;
    const { page: target, start, heading } = treeSegment;
    const flags = treeAncestors(treeRow, 7);
    const line = (column, from, to, role) => {
      const x = margin + column * 20 + 10;
      target.ops.push({ type: 'line', x1: x, y1: from, x2: x, y2: to, color: COLORS.accent, width: 1.7, treeRole: role, treeColumn: column, edgeNumber: treeRow.number });
    };
    flags.forEach((continues, column) => { if (continues) line(column, start, end, 'ancestor'); });
    // A non-last sibling keeps its stem through its notes and all descendants.
    if (!treeRow.isLast) line(flags.length, start, end, 'branch');
    else if (heading !== null) line(flags.length, start, heading, 'branch');
    if (heading !== null) {
      const x = margin + flags.length * 20 + 10;
      target.ops.push({ type: 'line', x1: x, y1: heading, x2: x + 13, y2: heading, color: COLORS.accent, width: 1.7, treeRole: 'arm', treeColumn: flags.length, edgeNumber: treeRow.number });
    }
    treeSegment = null;
  };
  const space = (height, continuation = '') => {
    if (y + height <= bottom) return;
    finishTreeSpan(bottom);
    newPage();
    if (continuation) { textOp(continuation, margin, y, 18, COLORS.accent, true); y += 29; }
    if (treeRow) treeSegment = { page, start: y - 6, heading: null };
  };
  newPage();
  for (const row of report.rows) {
    const indent = Math.min(Math.max(0, row.depth - 1), 6) * 20;
    const x = margin + (row.type === 'root' ? 13 : indent + 29);
    const width = pageWidth - margin - x - 12;
    const depthLabel = row.depth > 7 ? `［深さ ${row.depth}］` : '';
    const refLabel = row.cycle ? '［循環・既出の局面］' : row.reference ? '［合流・既出の局面］' : '';
    const title = row.type === 'root'
      ? `${row.id}  開始局面（${row.turn === 'b' ? '先手番' : '後手番'}）`
      : `${row.from} → ${row.to}　${row.label} ${refLabel}${depthLabel}`.trim();
    const titleLines = wrapText(title, width, 23, true, measureText);
    // Keep the heading with its evaluation and at least the first note line.
    space(Math.min(titleLines.length * 33 + (row.score !== null ? 28 : 0) + (row.comment ? 30 : 0) + 10, 160));
    if (row.type === 'root') page.ops.push({ type: 'rect', x: margin, y: y - 7, width: contentWidth, height: titleLines.length * 33 + 10, color: COLORS.pale });
    else {
      treeRow = row;
      treeSegment = { page, start: y - 6, heading: y + 13 };
    }
    for (const line of titleLines) {
      space(33, `${row.type === 'root' ? row.id : `${row.from} → ${row.to}`}（続き）`);
      textOp(line, x, y, 23, row.reference ? COLORS.accent : COLORS.ink, true);
      y += 33;
    }
    if (row.score !== null) {
      space(28, `${row.id}（続き）`);
      textOp(scoreText(row.score), x, y, 18, COLORS.muted);
      y += 28;
    }
    if (row.comment) {
      const noteLines = wrapText(`メモ：${row.comment}`, width, 21, false, measureText);
      for (const line of noteLines) {
        space(30, `${row.id} のメモ（続き）`);
        textOp(line, x, y, 21, COLORS.ink);
        y += 30;
      }
    }
    y += row.comment ? 14 : 10;
    finishTreeSpan(y - 6);
    treeRow = null;
  }
  return { pages, pageWidth, pageHeight, margin };
}

function heldPieces(hand) {
  return ['R', 'B', 'G', 'S', 'N', 'L', 'P'].filter(kind => hand[kind]).map(kind => `${BASE_NAMES[kind]}${hand[kind] > 1 ? hand[kind] : ''}`).join(' ') || 'なし';
}

function drawBoard(context, { position, x, y, size }) {
  const cell = size / 9;
  context.fillStyle = '#fbf6eb';
  context.fillRect(x, y, size, size);
  context.strokeStyle = '#a8a096';
  context.lineWidth = 1.1;
  for (let n = 0; n <= 9; n++) {
    context.beginPath(); context.moveTo(x + n * cell, y); context.lineTo(x + n * cell, y + size); context.stroke();
    context.beginPath(); context.moveTo(x, y + n * cell); context.lineTo(x + size, y + n * cell); context.stroke();
  }
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `16px ${FONT_FAMILY}`;
  context.fillStyle = COLORS.muted;
  for (let n = 0; n < 9; n++) context.fillText(String(9 - n), x + (n + 0.5) * cell, y - 13);
  for (let index = 0; index < 81; index++) {
    const piece = position.board[index];
    if (!piece) continue;
    const { file, rank } = squareToCoord(index);
    context.save();
    context.translate(x + (9.5 - file) * cell, y + (rank - 0.5) * cell);
    if (piece.side === 'w') context.rotate(Math.PI);
    context.font = `600 21px ${FONT_FAMILY}`;
    context.fillStyle = piece.promoted ? '#ad3038' : COLORS.ink;
    context.fillText(piece.promoted ? PROMOTED_NAMES[piece.kind] : BASE_NAMES[piece.kind], 0, 0);
    context.restore();
  }
  context.textAlign = 'left';
  context.textBaseline = 'top';
  context.font = `16px ${FONT_FAMILY}`;
  context.fillStyle = COLORS.muted;
  const captions = [`△ 持駒 ${heldPieces(position.hands.w)}`, `▲ 持駒 ${heldPieces(position.hands.b)}`];
  let captionY = y + size + 9;
  for (const caption of captions) {
    const wrapped = wrapText(caption, size, 16, false, (text, fontSize) => { context.font = `${fontSize}px ${FONT_FAMILY}`; return context.measureText(text).width; });
    for (const line of wrapped) { context.fillText(line, x, captionY); captionY += 21; }
  }
}

const encodeAscii = text => new TextEncoder().encode(text);
function utf16Hex(text) {
  let result = 'FEFF';
  for (let i = 0; i < text.length; i++) result += text.charCodeAt(i).toString(16).padStart(4, '0');
  return result;
}

function assemblePDF(images, width, height, title) {
  const parts = [];
  let size = 0;
  const offsets = [0];
  const append = value => {
    const bytes = typeof value === 'string' ? encodeAscii(value) : value;
    parts.push(bytes); size += bytes.byteLength;
  };
  const object = (number, content) => {
    offsets[number] = size;
    append(`${number} 0 obj\n`); append(content); append('\nendobj\n');
  };
  append(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, index) => `${3 + index * 3} 0 R`).join(' ')}] >>`);
  const pageWidth = 595.276;
  const pageHeight = 841.89;
  for (let index = 0; index < images.length; index++) {
    const pageId = 3 + index * 3;
    const imageId = pageId + 1;
    const contentId = pageId + 2;
    object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    offsets[imageId] = size;
    append(`${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${images[index].byteLength} >>\nstream\n`);
    append(images[index]); append('\nendstream\nendobj\n');
    const commands = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`;
    object(contentId, `<< /Length ${encodeAscii(commands).byteLength} >>\nstream\n${commands}endstream`);
  }
  const infoId = 3 + images.length * 3;
  object(infoId, `<< /Title <${utf16Hex(title)}> /Producer (Joseki Notebook) >>`);
  const xref = size;
  append(`xref\n0 ${infoId + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= infoId; id++) append(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${infoId + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const bytes = new Uint8Array(size);
  let position = 0;
  for (const part of parts) { bytes.set(part, position); position += part.byteLength; }
  return bytes;
}

/** Render Japanese with the browser's installed fonts, then package each page as an image in a PDF. */
export async function exportGraphPDF(book, { root = book?.root, includeComments = true, includeScores = true, onProgress } = {}) {
  if (typeof document === 'undefined') throw new Error('PDF出力はブラウザで実行してください。テキスト出力も利用できます。');
  onProgress?.({ phase: 'layout', current: 0, total: 1 });
  const report = buildGraphReport(book, { root, includeComments, includeScores });
  if (document.fonts?.ready) await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('このブラウザではPDFの描画に対応していません。テキスト出力を利用してください。');
  const measureText = (text, size, bold) => {
    context.font = `${bold ? '600 ' : ''}${size}px ${FONT_FAMILY}`;
    return context.measureText(text).width;
  };
  const layout = layoutGraphReport(report, { measureText });
  onProgress?.({ phase: 'layout', current: 1, total: 1 });
  const images = [];
  for (let index = 0; index < layout.pages.length; index++) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.textAlign = 'left';
    context.textBaseline = 'top';
    for (const op of layout.pages[index].ops) {
      if (op.type === 'text') {
        context.font = `${op.bold ? '600 ' : ''}${op.fontSize}px ${FONT_FAMILY}`;
        context.fillStyle = op.color;
        context.textAlign = 'left'; context.textBaseline = 'top';
        context.fillText(op.text, op.x, op.y);
      } else if (op.type === 'line') {
        context.strokeStyle = op.color; context.lineWidth = op.width;
        context.beginPath(); context.moveTo(op.x1, op.y1); context.lineTo(op.x2, op.y2); context.stroke();
      } else if (op.type === 'rect') {
        context.fillStyle = op.color; context.fillRect(op.x, op.y, op.width, op.height);
      } else if (op.type === 'board') drawBoard(context, op);
    }
    context.fillStyle = COLORS.muted;
    context.font = `17px ${FONT_FAMILY}`;
    context.textAlign = 'left'; context.textBaseline = 'top';
    context.fillText('定跡の進行と分岐', layout.margin, canvas.height - 55);
    context.textAlign = 'right';
    context.fillText(`${index + 1} / ${layout.pages.length}`, canvas.width - layout.margin, canvas.height - 55);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('PDF用の画像を作成できませんでした。')), 'image/jpeg', 0.94));
    images.push(new Uint8Array(await blob.arrayBuffer()));
    onProgress?.({ phase: 'render', current: index + 1, total: layout.pages.length });
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  const bytes = assemblePDF(images, canvas.width, canvas.height, report.title);
  return {
    bytes, stats: { ...report.stats, pages: layout.pages.length },
    warnings: ['このPDFは文字化けを防ぐため画像として出力しています。文字検索・コピーにはテキスト出力を利用してください。'],
  };
}
