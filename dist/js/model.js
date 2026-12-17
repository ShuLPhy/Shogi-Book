import {
  START_SFEN,
  createPosition,
  toSFEN,
  positionKey,
  legalMoves,
  applyMove,
  parseUSI,
  moveUSI,
} from './engine.js';

const LIBRARY_FORMAT = 'joseki-notebook';
const BOOK_FORMAT = 'joseki-notebook-book';
const DATABASE_NAME = 'joseki-notebook';
const DATABASE_VERSION = 1;
const STORE_NAME = 'workspace';
const LIBRARY_KEY = 'library';
const FOLDER_LAYOUT_VERSION = 1;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => typeof structuredClone === 'function'
  ? structuredClone(value)
  : JSON.parse(JSON.stringify(value));

function fail(message) {
  throw new Error(message);
}

function titleText(value, fallback = '') {
  if (typeof value !== 'string') fail('名前は文字列で指定してください。');
  const result = value.trim() || fallback;
  if (!result) fail('名前を入力してください。');
  if (/[\u0000-\u001f\u007f]/.test(result)) fail('名前に制御文字は使用できません。');
  if (result.length > 200) fail('名前は200文字以内で入力してください。');
  return result;
}

function folderName(value) {
  const result = titleText(value);
  if (/[\\/]/.test(result)) fail('フォルダ名に / や \\ は使用できません。階層は子フォルダを作って整理してください。');
  return result;
}

function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function folderById(library, folderId) {
  if (folderId === null || folderId === undefined) return null;
  const folder = library.folders.find(item => item.id === folderId);
  if (!folder) fail('指定されたフォルダが見つかりません。');
  return folder;
}

function bookById(library, bookId) {
  const book = library.books.find(item => item.id === bookId);
  if (!book) fail('指定された定跡が見つかりません。');
  return book;
}

function directoryOrder(value) {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 0) fail('フォルダ・定跡の並び順が不正です。');
  return value;
}

function setDirectoryOrder(entries) {
  entries.forEach(({ item }, index) => { item.order = index; });
}

function libraryItem(library, entry) {
  if (!record(entry) || !validId(entry.id) || !['folder', 'book'].includes(entry.kind)) {
    fail('移動するフォルダ・定跡の指定が不正です。');
  }
  return {
    kind: entry.kind,
    item: entry.kind === 'folder' ? folderById(library, entry.id) : bookById(library, entry.id),
  };
}

function parentOf({ kind, item }) {
  return kind === 'folder' ? item.parentId : item.folderId;
}

function assertFolderDestination(library, folder, parentId) {
  let parent = folderById(library, parentId);
  const seen = new Set([folder.id]);
  while (parent) {
    if (seen.has(parent.id)) fail('自分自身や子フォルダの中には移動できません。');
    seen.add(parent.id);
    parent = folderById(library, parent.parentId);
  }
  assertSiblingName(library, folder.name, parentId, folder.id);
}

function assertSiblingName(library, name, parentId, exceptId = null) {
  if (library.folders.some(folder => folder.id !== exceptId
      && folder.parentId === parentId && folder.name === name)) {
    fail('この場所には同じ名前のフォルダがあります。');
  }
}

function nodeAt(book, key) {
  if (!own(book.nodes, key)) fail('指定された局面が見つかりません。');
  return book.nodes[key];
}

function touch(book) {
  book.updatedAt = Date.now();
}

function nodeMetadata(raw) {
  const comment = raw.comment === undefined ? '' : raw.comment;
  const score = raw.score === undefined ? null : raw.score;
  const marked = raw.marked === undefined ? false : raw.marked;
  if (typeof comment !== 'string') fail('局面コメントの形式が不正です。');
  if (score !== null && (typeof score !== 'number' || !Number.isFinite(score))) {
    fail('評価値は有限の数値または未設定にしてください。');
  }
  if (typeof marked !== 'boolean') fail('復習チェックの形式が不正です。');
  return { comment, score, marked };
}

function positionFromNode(node, key) {
  if (!record(node) || typeof node.sfen !== 'string') fail('局面データの形式が不正です。');
  let position;
  try {
    position = createPosition(node.sfen);
  } catch (error) {
    fail(`局面を読み込めません: ${error.message}`);
  }
  if (positionKey(position) !== key) fail('局面キーと盤面が一致しません。');
  return position;
}

function reachableKeys(book, edges = book.edges, root = book.root) {
  const visited = new Set([root]);
  const queue = [root];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    for (const edge of edges[queue[cursor]] || []) {
      if (own(book.nodes, edge.to) && !visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return visited;
}

function pathFromParents(parents, key) {
  const path = [];
  for (let current = key; current !== null; current = parents.get(current) ?? null) {
    path.push(current);
  }
  return path.reverse();
}

/** Unique identities are separate from position keys. */
export function id() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function emptyLibrary() {
  return { format: LIBRARY_FORMAT, version: 2, folderLayoutVersion: FOLDER_LAYOUT_VERSION, folders: [], books: [], activeBookId: null };
}

/** Mixed sibling order; legacy entries keep their original folders-then-books order. */
export function directoryItems(library, parentId = null) {
  folderById(library, parentId);
  const entries = [
    ...library.folders.filter(item => item.parentId === parentId).map(item => ({ kind: 'folder', item })),
    ...library.books.filter(item => item.folderId === parentId).map(item => ({ kind: 'book', item })),
  ];
  return entries.map((entry, index) => ({ ...entry, index })).sort((a, b) => {
    const orderA = a.item.order ?? Infinity;
    const orderB = b.item.order ?? Infinity;
    return orderA - orderB || a.index - b.index;
  }).map(({ kind, item }) => ({ kind, item }));
}

/** Insert before a sibling, or append to a folder. Validate everything before mutating. */
export function moveLibraryItem(library, source, { parentId = null, before = null } = {}) {
  const moving = libraryItem(library, source);
  folderById(library, parentId);
  if (moving.kind === 'folder') assertFolderDestination(library, moving.item, parentId);
  const anchor = before === null ? null : libraryItem(library, before);
  if (anchor && parentOf(anchor) !== parentId) fail('並べ替え先が同じフォルダ内にありません。');
  if (anchor?.item === moving.item) return moving.item;
  const oldParentId = parentOf(moving);
  const destination = directoryItems(library, parentId).filter(entry => entry.item !== moving.item);
  const index = anchor ? destination.findIndex(entry => entry.item === anchor.item) : destination.length;
  if (index < 0) fail('並べ替え先が見つかりません。');
  destination.splice(index, 0, moving);
  const previous = oldParentId === parentId ? null
    : directoryItems(library, oldParentId).filter(entry => entry.item !== moving.item);
  if (moving.kind === 'folder') moving.item.parentId = parentId;
  else {
    moving.item.folderId = parentId;
    touch(moving.item);
  }
  if (previous) setDirectoryOrder(previous);
  setDirectoryOrder(destination);
  return moving.item;
}

export function createFolder(library, name, parentId = null) {
  folderById(library, parentId);
  const normalizedName = folderName(name);
  assertSiblingName(library, normalizedName, parentId);
  const siblings = directoryItems(library, parentId);
  const folder = { id: id(), name: normalizedName, parentId, order: siblings.length };
  setDirectoryOrder(siblings);
  library.folders.push(folder);
  return folder;
}

export function renameFolder(library, folderId, name) {
  const folder = folderById(library, folderId);
  if (!folder) fail('最上位のフォルダは変更できません。');
  const normalizedName = folderName(name);
  assertSiblingName(library, normalizedName, folder.parentId, folder.id);
  folder.name = normalizedName;
  return folder;
}

export function moveFolder(library, folderId, parentId = null) {
  const folder = folderById(library, folderId);
  if (!folder) fail('最上位のフォルダは移動できません。');
  if (folder.parentId === parentId) return folder;
  return moveLibraryItem(library, { kind: 'folder', id: folderId }, { parentId });
}

export function removeFolder(library, folderId) {
  const folder = folderById(library, folderId);
  if (!folder) fail('最上位のフォルダは削除できません。');
  if (library.folders.some(item => item.parentId === folderId)
      || library.books.some(book => book.folderId === folderId)) {
    fail('このフォルダには定跡または子フォルダがあります。先に移動または削除してください。');
  }
  library.folders = library.folders.filter(item => item.id !== folderId);
  return folder;
}

export function createBook(library, title, folderId = null, sfen = START_SFEN) {
  folderById(library, folderId);
  const position = createPosition(sfen);
  const root = positionKey(position);
  const timestamp = Date.now();
  const book = {
    id: id(),
    title: titleText(title, '無題の定跡'),
    folderId,
    root,
    nodes: { [root]: { sfen: toSFEN(position), comment: '', score: null, marked: false } },
    edges: {},
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const siblings = directoryItems(library, folderId);
  book.order = siblings.length;
  setDirectoryOrder(siblings);
  library.books.push(book);
  if (!library.activeBookId) library.activeBookId = book.id;
  return book;
}

export function moveBook(library, bookId, folderId = null) {
  const book = bookById(library, bookId);
  folderById(library, folderId);
  if (book.folderId === folderId) { touch(book); return book; }
  return moveLibraryItem(library, { kind: 'book', id: bookId }, { parentId: folderId });
}

/** Start an independent book at a selected position, optionally copying its continuations. */
export function createBookFromPosition(library, sourceBookId, key, title, folderId = null, {
  includeContinuations = false,
} = {}) {
  if (typeof includeContinuations !== 'boolean') fail('継続手順のコピー指定が不正です。');
  const source = bookById(library, sourceBookId);
  nodeAt(source, key);
  const keys = includeContinuations ? reachableKeys(source, source.edges, key) : new Set([key]);
  const nodes = {};
  const edges = {};
  for (const selected of keys) {
    const node = nodeAt(source, selected);
    nodes[selected] = { sfen: toSFEN(positionFromNode(node, selected)), ...nodeMetadata(node) };
    if (includeContinuations && source.edges[selected]?.length) {
      edges[selected] = source.edges[selected].map(edge => ({ usi: edge.usi, to: edge.to }));
    }
  }
  const book = createBook(library, title, folderId, nodes[key].sfen);
  book.nodes = nodes;
  book.edges = edges;
  return book;
}

/** Add a graph edge; an existing position, annotation and continuation are reused. */
export function addMove(book, fromKey, usiOrMove) {
  const position = createPosition(nodeAt(book, fromKey).sfen);
  let requested;
  let usi;
  try {
    requested = typeof usiOrMove === 'string' ? parseUSI(usiOrMove.trim()) : usiOrMove;
    if (!record(requested)) fail('指し手の形式が不正です。');
    usi = moveUSI(requested);
  } catch {
    fail('指し手の形式が不正です。');
  }
  const move = legalMoves(position).find(candidate => moveUSI(candidate) === usi);
  if (!move) fail('この局面では指せない手です。');
  const nextPosition = applyMove(position, move);
  const to = positionKey(nextPosition);
  const list = book.edges[fromKey] || [];
  const existingEdge = list.find(edge => edge.usi === usi);
  if (existingEdge && existingEdge.to !== to) fail('登録済みの指し手と行き先が一致しません。');
  const createdNode = !own(book.nodes, to);
  const createdEdge = !existingEdge;
  if (createdNode) {
    book.nodes[to] = { sfen: toSFEN(nextPosition), comment: '', score: null, marked: false };
  }
  if (createdEdge) book.edges[fromKey] = [...list, { usi, to }];
  if (createdNode || createdEdge) touch(book);
  return { to, createdNode, createdEdge };
}

export function setNodeMeta(book, key, patch) {
  const node = nodeAt(book, key);
  if (!record(patch)) fail('局面の更新内容が不正です。');
  const next = nodeMetadata({
    comment: own(patch, 'comment') ? patch.comment : node.comment,
    score: own(patch, 'score') ? patch.score : node.score,
    marked: own(patch, 'marked') ? patch.marked : node.marked,
  });
  if (node.comment !== next.comment || node.score !== next.score || node.marked !== next.marked) {
    Object.assign(node, next);
    touch(book);
  }
  return node;
}

export function incomingEdges(book, key) {
  nodeAt(book, key);
  const result = [];
  for (const [from, edges] of Object.entries(book.edges)) {
    for (const edge of edges) {
      if (edge.to === key) result.push({ from, usi: edge.usi, to: key });
    }
  }
  return result;
}

/** Return one shortest route from the book root. The avoid option excludes nodes. */
export function findPath(book, key, { avoid } = {}) {
  if (!own(book.nodes, key)) return null;
  const blocked = avoid instanceof Set ? avoid
    : new Set(Array.isArray(avoid) ? avoid : avoid === undefined ? [] : [avoid]);
  if (blocked.has(book.root) || blocked.has(key)) return null;
  const parents = new Map([[book.root, null]]);
  const queue = [book.root];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    if (current === key) return pathFromParents(parents, current);
    for (const edge of book.edges[current] || []) {
      if (!parents.has(edge.to) && !blocked.has(edge.to) && own(book.nodes, edge.to)) {
        parents.set(edge.to, current);
        queue.push(edge.to);
      }
    }
  }
  return null;
}

/** Delete an edge and only those positions no longer reachable by any route. */
export function removeEdge(book, fromKey, usi) {
  nodeAt(book, fromKey);
  const original = book.edges[fromKey] || [];
  if (!original.some(edge => edge.usi === usi)) return { removedNodes: 0, removedEdges: 0 };
  const oldNodeCount = Object.keys(book.nodes).length;
  const oldEdgeCount = Object.values(book.edges).reduce((total, edges) => total + edges.length, 0);
  const remaining = original.filter(edge => edge.usi !== usi);
  if (remaining.length) book.edges[fromKey] = remaining;
  else delete book.edges[fromKey];
  const reachable = reachableKeys(book);
  for (const key of Object.keys(book.nodes)) {
    if (!reachable.has(key)) delete book.nodes[key];
  }
  for (const [from, edges] of Object.entries(book.edges)) {
    if (!reachable.has(from)) delete book.edges[from];
    else {
      const kept = edges.filter(edge => reachable.has(edge.to));
      if (kept.length) book.edges[from] = kept;
      else delete book.edges[from];
    }
  }
  const newEdgeCount = Object.values(book.edges).reduce((total, edges) => total + edges.length, 0);
  touch(book);
  return {
    removedNodes: oldNodeCount - Object.keys(book.nodes).length,
    removedEdges: oldEdgeCount - newEdgeCount,
  };
}

export function moveEdge(book, fromKey, usi, direction) {
  nodeAt(book, fromKey);
  const list = book.edges[fromKey] || [];
  const delta = direction === 'up' ? -1 : direction === 'down' ? 1 : direction;
  if (delta !== -1 && delta !== 1) fail('移動方向が不正です。');
  const index = list.findIndex(edge => edge.usi === usi);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= list.length) return false;
  [list[index], list[next]] = [list[next], list[index]];
  touch(book);
  return true;
}

/** Each book position is a single quiz candidate, even when routes merge or loop. */
export function getCandidates(library, {
  bookIds,
  onlyMarked = false,
  side = 'all',
  minimumPly = 0,
} = {}) {
  if (!['all', 'b', 'w'].includes(side)) fail('出題する手番の指定が不正です。');
  const chosen = bookIds === undefined ? null : new Set(bookIds);
  const minimum = Number.isFinite(Number(minimumPly)) ? Math.max(0, Math.floor(Number(minimumPly))) : 0;
  const result = [];
  for (const book of library.books) {
    if (chosen && !chosen.has(book.id)) continue;
    const parents = new Map([[book.root, null]]);
    const queue = [{ key: book.root, ply: 0 }];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const { key, ply } = queue[cursor];
      const node = book.nodes[key];
      const edges = book.edges[key] || [];
      if (node && edges.length && ply >= minimum && (!onlyMarked || node.marked)
          && (side === 'all' || createPosition(node.sfen).turn === side)) {
        result.push({ bookId: book.id, key, ply, path: pathFromParents(parents, key) });
      }
      for (const edge of edges) {
        if (!parents.has(edge.to) && own(book.nodes, edge.to)) {
          parents.set(edge.to, key);
          queue.push({ key: edge.to, ply: ply + 1 });
        }
      }
    }
  }
  return result;
}

function normalizeBook(raw, { preserveIdentity = true } = {}) {
  if (!record(raw) || !record(raw.nodes) || !record(raw.edges)) fail('定跡ファイルの形式が不正です。');
  const title = titleText(raw.title, '読み込んだ定跡');
  const defaultRoot = positionKey(createPosition(START_SFEN));
  const root = raw.root === undefined ? defaultRoot : raw.root;
  if (typeof root !== 'string' || !own(raw.nodes, root)) fail('定跡の開始局面が見つかりません。');
  if (preserveIdentity && !validId(raw.id)) fail('定跡IDが不正です。');
  const positions = new Map();
  const nodes = {};
  for (const [key, node] of Object.entries(raw.nodes)) {
    const position = positionFromNode(node, key);
    positions.set(key, position);
    nodes[key] = { sfen: toSFEN(position), ...nodeMetadata(node) };
  }
  const edges = {};
  for (const [from, list] of Object.entries(raw.edges)) {
    if (!positions.has(from) || !Array.isArray(list)) fail('定跡の分岐データが不正です。');
    if (!list.length) continue;
    const position = positions.get(from);
    const legal = new Map(legalMoves(position).map(move => [moveUSI(move), move]));
    const seen = new Set();
    edges[from] = list.map(edge => {
      if (!record(edge) || typeof edge.usi !== 'string' || typeof edge.to !== 'string'
          || !positions.has(edge.to) || seen.has(edge.usi)) fail('不正または重複した指し手が含まれています。');
      const move = legal.get(edge.usi);
      if (!move || positionKey(applyMove(position, move)) !== edge.to) {
        fail(`指し手「${edge.usi}」と局面のつながりが不正です。`);
      }
      seen.add(edge.usi);
      return { usi: edge.usi, to: edge.to };
    });
  }
  const timestamp = Date.now();
  const book = {
    id: preserveIdentity ? raw.id : id(),
    title,
    folderId: preserveIdentity ? (raw.folderId ?? null) : null,
    root,
    nodes,
    edges,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : timestamp,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : timestamp,
  };
  if (preserveIdentity && raw.order !== undefined) book.order = directoryOrder(raw.order);
  if (reachableKeys(book).size !== Object.keys(nodes).length) {
    fail('開始局面から到達できない局面が含まれています。');
  }
  return book;
}

/** Read a legacy v1 book, a v2 standalone book, or a current in-memory book. */
export function importBookJSON(raw) {
  let source = raw;
  if (typeof source === 'string') {
    try { source = JSON.parse(source); }
    catch { fail('JSONファイルを読み込めません。ファイルの内容を確認してください。'); }
  }
  if (!record(source)) fail('定跡ファイルの形式が不正です。');
  if (source.format === LIBRARY_FORMAT) fail('ライブラリ全体のファイルです。全体バックアップの読み込みを選んでください。');
  if (source.format === BOOK_FORMAT) {
    if (source.version !== 2) fail('この定跡ファイルのバージョンには対応していません。');
    source = source.book;
  } else if (source.format !== undefined
      || (source.version !== undefined && source.version !== 1 && source.version !== 2)) {
    fail('対応していない定跡ファイル形式です。');
  }
  return normalizeBook(source, { preserveIdentity: false });
}

export function exportBook(book) {
  return { format: BOOK_FORMAT, version: 2, book: clone(book) };
}

/** Merge graph data. In keep mode only empty existing metadata is filled. */
export function mergeBooks(target, source, { metadata = 'keep' } = {}) {
  if (metadata !== 'keep' && metadata !== 'incoming') fail('統合方法の指定が不正です。');
  if (target.root !== source.root) fail('開始局面が異なる定跡は統合できません。別の定跡として読み込んでください。');
  for (const [from, edges] of Object.entries(source.edges)) {
    const existing = new Map((target.edges[from] || []).map(edge => [edge.usi, edge.to]));
    for (const edge of edges) {
      if (existing.has(edge.usi) && existing.get(edge.usi) !== edge.to) {
        fail('同じ指し手に異なる行き先が登録されているため統合できません。');
      }
    }
  }
  const stats = { addedNodes: 0, addedEdges: 0, matchedNodes: 0, updatedNodes: 0 };
  for (const [key, node] of Object.entries(source.nodes)) {
    if (!own(target.nodes, key)) {
      target.nodes[key] = { sfen: node.sfen, ...nodeMetadata(node) };
      stats.addedNodes++;
      continue;
    }
    stats.matchedNodes++;
    const current = target.nodes[key];
    const next = {
      comment: metadata === 'incoming' ? node.comment : current.comment || node.comment,
      score: metadata === 'incoming' ? node.score : current.score ?? node.score,
      marked: Boolean(current.marked || node.marked),
    };
    if (current.comment !== next.comment || current.score !== next.score || current.marked !== next.marked) {
      Object.assign(current, next);
      stats.updatedNodes++;
    }
  }
  for (const [from, edges] of Object.entries(source.edges)) {
    const current = target.edges[from] || [];
    const seen = new Set(current.map(edge => edge.usi));
    for (const edge of edges) {
      if (!seen.has(edge.usi)) {
        current.push({ usi: edge.usi, to: edge.to });
        seen.add(edge.usi);
        stats.addedEdges++;
      }
    }
    if (current.length) target.edges[from] = current;
  }
  if (stats.addedNodes || stats.addedEdges || stats.updatedNodes) touch(target);
  return stats;
}

/** Validate a complete backup before the caller replaces any current data. */
export function validateLibrary(raw) {
  let source = raw;
  if (typeof source === 'string') {
    try { source = JSON.parse(source); }
    catch { fail('バックアップのJSONを読み込めません。'); }
  }
  if (!record(source) || source.format !== LIBRARY_FORMAT || source.version !== 2
      || !Array.isArray(source.folders) || !Array.isArray(source.books)) {
    fail('対応していないライブラリのバックアップ形式です。');
  }
  if (source.folderLayoutVersion !== undefined && source.folderLayoutVersion !== FOLDER_LAYOUT_VERSION) {
    fail('対応していないフォルダ構造のバックアップ形式です。');
  }
  const library = emptyLibrary();
  const ids = new Set();
  for (const rawFolder of source.folders) {
    if (!record(rawFolder) || !validId(rawFolder.id) || ids.has(rawFolder.id)) fail('フォルダIDが不正または重複しています。');
    const parentId = rawFolder.parentId ?? null;
    if (parentId !== null && !validId(parentId)) fail('親フォルダの指定が不正です。');
    const name = folderName(rawFolder.name);
    assertSiblingName(library, name, parentId);
    const folder = { id: rawFolder.id, name, parentId };
    if (rawFolder.order !== undefined) folder.order = directoryOrder(rawFolder.order);
    library.folders.push(folder);
    ids.add(rawFolder.id);
  }
  const folders = new Map(library.folders.map(folder => [folder.id, folder]));
  const finished = new Set();
  for (const folder of library.folders) {
    const currentPath = new Set();
    let current = folder.id;
    while (current !== null && !finished.has(current)) {
      if (currentPath.has(current)) fail('フォルダの階層が循環しています。');
      const item = folders.get(current);
      if (!item) fail('存在しない親フォルダが指定されています。');
      currentPath.add(current);
      current = item.parentId;
    }
    for (const key of currentPath) finished.add(key);
  }
  for (const rawBook of source.books) {
    if (!record(rawBook) || !validId(rawBook.id) || ids.has(rawBook.id)) fail('定跡IDが不正または重複しています。');
    const book = normalizeBook(rawBook);
    if (book.folderId !== null && !folders.has(book.folderId)) fail('定跡の保存先フォルダが見つかりません。');
    ids.add(book.id);
    library.books.push(book);
  }
  library.activeBookId = library.books.some(book => book.id === source.activeBookId)
    ? source.activeBookId : library.books[0]?.id ?? null;
  for (const parentId of [null, ...library.folders.map(folder => folder.id)]) {
    setDirectoryOrder(directoryItems(library, parentId));
  }
  // Earlier releases displayed an implicit "自分の定跡" above all stored roots.
  // Make that container a normal folder once, keeping every existing identity,
  // annotation and sibling order. A same-named old folder is still its child.
  if (source.folderLayoutVersion === undefined) {
    const previousRoots = directoryItems(library);
    let rootId = id();
    while (ids.has(rootId)) rootId = id();
    library.folders.push({ id: rootId, name: '自分の定跡', parentId: null, order: 0 });
    for (const { kind, item } of previousRoots) {
      if (kind === 'folder') item.parentId = rootId;
      else item.folderId = rootId;
    }
  }
  return library;
}

let databasePromise;
let saveQueue = Promise.resolve();

function openDatabase() {
  if (databasePromise) return databasePromise;
  if (!globalThis.indexedDB) return Promise.reject(new Error('このブラウザでは保存機能を利用できません。JSONでバックアップしてください。'));
  databasePromise = new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let cancelled = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onerror = () => reject(request.error || new Error('保存領域を開けませんでした。'));
    request.onblocked = () => {
      cancelled = true;
      reject(new Error('別のタブが保存領域を使用しています。このアプリの他のタブを閉じて再読み込みしてください。'));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (cancelled) { database.close(); return; }
      database.onversionchange = () => { database.close(); databasePromise = undefined; };
      resolve(database);
    };
  }).catch(error => {
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

export async function loadLibrary() {
  await saveQueue.catch(() => {});
  const database = await openDatabase();
  const stored = await new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(LIBRARY_KEY);
    transaction.oncomplete = () => resolve(request.result ?? null);
    transaction.onerror = () => reject(transaction.error || new Error('定跡を読み込めませんでした。'));
    transaction.onabort = () => reject(transaction.error || new Error('定跡の読み込みが中断されました。'));
  });
  if (stored === null) return null;
  const library = validateLibrary(stored);
  // Persist the migration before exposing the new folder IDs to view state.
  // IndexedDB commits this snapshot atomically; a failed write keeps the old one.
  if (stored.folderLayoutVersion === undefined) await saveLibrary(library);
  return library;
}

/** Capture now, then write snapshots in order; the returned promise reports this save. */
export function saveLibrary(library) {
  let snapshot;
  try { snapshot = clone(library); }
  catch { return Promise.reject(new Error('保存するデータをコピーできませんでした。')); }
  const pending = saveQueue.catch(() => {}).then(async () => {
    const database = await openDatabase();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(snapshot, LIBRARY_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('定跡を保存できませんでした。JSONでバックアップしてください。'));
      transaction.onabort = () => reject(transaction.error || new Error('保存が中断されました。JSONでバックアップしてください。'));
    });
  });
  saveQueue = pending.catch(() => {});
  return pending;
}
