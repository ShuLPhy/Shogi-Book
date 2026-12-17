import {
  emptyLibrary,
  createFolder,
  createBook,
  addMove,
  setNodeMeta,
} from './model.js';

function addLine(book, moves) {
  const path = [book.root];
  for (const move of moves) path.push(addMove(book, path.at(-1), move).to);
  return path;
}

/** Small, explicitly labelled examples used only when no saved library exists. */
export function createDemoLibrary() {
  const library = emptyLibrary();
  const personal = createFolder(library, '自分の定跡');
  const sente = createFolder(library, '先手', personal.id);
  const shiken = createFolder(library, '四間飛車', sente.id);
  const taikou = createFolder(library, '対抗系', shiken.id);
  const ibisha = createFolder(library, '相居飛車', sente.id);
  const kakugawari = createFolder(library, '角換わり', ibisha.id);
  createFolder(library, '後手', personal.id);

  const mainBook = createBook(library, '四間飛車の基本形', taikou.id);
  const a = addLine(mainBook, [
    '7g7f', '8c8d', '6g6f', '3c3d', '2h6h', '7a6b', '7i7h', '5a4b', '5i4h',
  ]);
  const b = addLine(mainBook, [
    '7g7f', '3c3d', '6g6f', '8c8d', '7i7h', '7a6b', '2h6h', '5a4b', '5i4h',
  ]);
  setNodeMeta(mainBook, mainBook.root, {
    comment: '操作確認用のサンプル定跡です。手順前後の合流、分岐の選択、復習チェックを試せます。評価値0は手動入力の表示例です。',
  });
  setNodeMeta(mainBook, a[4], {
    marked: true,
    score: 0,
    comment: '△８四歩と△３四歩の手順前後で合流。▲６八飛と▲７八銀の進め方を登録したサンプルです。',
  });
  setNodeMeta(mainBook, a[5], {
    comment: '飛車を６八へ動かした分岐です。ここでは△６二銀を登録しています。',
  });
  setNodeMeta(mainBook, a[6], {
    marked: true,
    comment: '次に▲７八銀と進むと、銀を先に動かした手順と同じ局面になります。',
  });
  setNodeMeta(mainBook, b[5], {
    comment: '先に銀を７八へ動かした分岐です。ここでも△６二銀を登録しています。',
  });
  setNodeMeta(mainBook, b[6], {
    marked: true,
    comment: 'この順では▲６八飛を登録しています。飛車を先に動かした手順と合流します。',
  });
  setNodeMeta(mainBook, a[7], {
    marked: true,
    comment: '▲６八飛と▲７八銀の順を入れ替えた2つの手順が、再び合流しました。',
  });
  setNodeMeta(mainBook, a[9], {
    comment: '玉を移動したところまでの短いサンプルです。盤上で次の手を入力すると、ここから自分の研究を続けられます。',
  });

  const exchangeBook = createBook(library, '角交換までの一例', kakugawari.id);
  const exchange = addLine(exchangeBook, [
    '7g7f', '3c3d', '2g2f', '8c8d', '2f2e', '8d8e', '8h7g', '2b7g+', '8i7g',
  ]);
  setNodeMeta(exchangeBook, exchangeBook.root, {
    comment: '角を交換するまでの操作サンプルです。取った駒は持ち駒へ自動的に移ります。',
  });
  setNodeMeta(exchangeBook, exchange[7], {
    marked: true,
    comment: '△同角成から、▲同桂と取り返す手順を登録しています。',
  });
  setNodeMeta(exchangeBook, exchange[8], {
    marked: true,
    comment: '▲同桂で取り返す局面です。成り駒を取ると、持ち駒では元の駒に戻ることを確認できます。',
  });
  setNodeMeta(exchangeBook, exchange[9], {
    comment: '双方の角が持ち駒になったところで、このサンプルは終わります。',
  });

  library.activeBookId = mainBook.id;
  return { library, bookId: mainBook.id, path: a.slice(0, 5) };
}
