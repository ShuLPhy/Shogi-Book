import { squareToCoord } from './engine.js';
import { buildGraphReport } from './graph-report.js';
import { layoutGraphReport, wrapText, REPORT_COLORS as COLORS } from './graph-layout.js';
export { buildGraphReport, exportGraphText } from './graph-report.js';
export { layoutGraphReport } from './graph-layout.js';

const FONT_FAMILY = '"Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Yu Gothic", "Meiryo", sans-serif';
const BASE_NAMES = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉' };
const PROMOTED_NAMES = { P: 'と', L: '杏', N: '圭', S: '全', B: '馬', R: '龍' };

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
  context.font = `${Math.min(16, cell * 0.6)}px ${FONT_FAMILY}`;
  context.fillStyle = COLORS.muted;
  for (let n = 0; n < 9; n++) context.fillText(String(9 - n), x + (n + 0.5) * cell, y - 13);
  for (let index = 0; index < 81; index++) {
    const piece = position.board[index];
    if (!piece) continue;
    const { file, rank } = squareToCoord(index);
    context.save();
    context.translate(x + (9.5 - file) * cell, y + (rank - 0.5) * cell);
    if (piece.side === 'w') context.rotate(Math.PI);
    context.font = `600 ${Math.min(21, cell * 0.76)}px ${FONT_FAMILY}`;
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
  object(infoId, `<< /Title <${utf16Hex(title)}> /Producer <${utf16Hex('将棋研究帳')}> >>`);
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
        context.lineCap = 'round';
        context.beginPath(); context.moveTo(op.x1, op.y1); context.lineTo(op.x2, op.y2); context.stroke();
      } else if (op.type === 'rect') {
        context.fillStyle = op.color;
        if (op.radius && context.roundRect) { context.beginPath(); context.roundRect(op.x, op.y, op.width, op.height, op.radius); context.fill(); }
        else context.fillRect(op.x, op.y, op.width, op.height);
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
