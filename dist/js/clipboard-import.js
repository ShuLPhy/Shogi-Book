/** Read only after a user action. Manual pasting remains available on every path. */
export async function readClipboardText(clipboard) {
  if (!clipboard || typeof clipboard.readText !== 'function') {
    throw new Error('この環境ではクリップボードを読み取れません。入力欄に直接貼り付けてください。');
  }
  let text;
  try {
    // Call before yielding so browsers can use the click's transient activation.
    text = await clipboard.readText();
  } catch {
    throw new Error('クリップボードを読み取れませんでした。入力欄に直接貼り付けてください。');
  }
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('クリップボードに棋譜のテキストがありません。棋譜をコピーするか、入力欄に直接貼り付けてください。');
  }
  return text;
}

/** Ignore stale async results after another import, an edit, or a closed dialog. */
export function createImportGate(isCurrent) {
  let revision = 0;
  return {
    begin() {
      const startedAt = ++revision;
      return () => startedAt === revision && Boolean(isCurrent());
    },
    cancel() { revision++; },
  };
}
