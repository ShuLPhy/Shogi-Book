import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLibrary, createFolder, createBook, addMove, setNodeMeta, findPath,
  directoryItems, moveLibraryItem, renameFolder, moveFolder, removeFolder,
  validateLibrary,
} from '../dist/js/model.js';

const names = (library, parentId = null) => directoryItems(library, parentId)
  .map(({ item }) => item.name ?? item.title);
const asLegacy = library => {
  const copy = structuredClone(library);
  delete copy.folderLayoutVersion;
  return copy;
};

function oldWorkspace() {
  const library = emptyLibrary();
  const first = createFolder(library, '先手');
  const direct = createBook(library, '最上位に保存した定跡');
  const second = createFolder(library, '後手');
  const nested = createFolder(library, '四間飛車', first.id);
  const book = createBook(library, '対抗系', nested.id);
  const move = addMove(book, book.root, '7g7f');
  setNodeMeta(book, move.to, { comment: '移行前からのメモ', score: 150, marked: true });
  library.activeBookId = book.id;
  return { library: asLegacy(library), first, direct, second, nested, book, key: move.to };
}

test('legacy virtual root becomes one real folder while preserving identities, graph, and mixed order', () => {
  const { library: old, first, direct, second, nested, book, key } = oldWorkspace();
  const original = structuredClone(old);
  const migrated = validateLibrary(old);
  assert.equal(migrated.folderLayoutVersion, 1);
  assert.deepEqual(names(migrated), ['自分の定跡']);
  const root = directoryItems(migrated)[0].item;
  assert(!old.folders.some(folder => folder.id === root.id));
  assert(!old.books.some(item => item.id === root.id));
  assert.deepEqual(names(migrated, root.id), ['先手', '最上位に保存した定跡', '後手']);
  assert.deepEqual(directoryItems(migrated, root.id).map(({ item }) => item.order), [0, 1, 2]);
  assert.equal(migrated.folders.find(folder => folder.id === first.id).parentId, root.id);
  assert.equal(migrated.folders.find(folder => folder.id === second.id).parentId, root.id);
  assert.equal(migrated.folders.find(folder => folder.id === nested.id).parentId, first.id);
  assert.equal(migrated.books.find(item => item.id === direct.id).folderId, root.id);
  const retained = migrated.books.find(item => item.id === book.id);
  assert.deepEqual(retained, book, 'nested books retain all graph fields and timestamps');
  assert.deepEqual(findPath(retained, key), [book.root, key]);
  assert.equal(migrated.activeBookId, book.id);
  assert.deepEqual(old, original, 'import validation never modifies the input');
});

test('legacy backups without ranks preserve the folders-then-books presentation', () => {
  const { library } = oldWorkspace();
  for (const item of [...library.folders, ...library.books]) delete item.order;
  const migrated = validateLibrary(JSON.stringify(library));
  const root = directoryItems(migrated)[0].item;
  assert.deepEqual(names(migrated, root.id), ['先手', '後手', '最上位に保存した定跡']);
  assert.deepEqual(validateLibrary(JSON.stringify(migrated)), migrated);
});

test('an existing legacy folder named 自分の定跡 remains a distinct child', () => {
  const library = emptyLibrary();
  const oldFolder = createFolder(library, '自分の定跡');
  const oldBook = createBook(library, '同名フォルダの本', oldFolder.id);
  const migrated = validateLibrary(asLegacy(library));
  const root = directoryItems(migrated)[0].item;
  assert.notEqual(root.id, oldFolder.id);
  assert.deepEqual(names(migrated, root.id), ['自分の定跡']);
  assert.equal(migrated.folders.find(folder => folder.id === oldFolder.id).parentId, root.id);
  assert.equal(migrated.books[0].folderId, oldFolder.id);
  assert.equal(migrated.books[0].id, oldBook.id);
  assert.deepEqual(validateLibrary(migrated), migrated);
});

test('top-level folders can be siblings of 自分の定跡 and all remain ordinary editable folders', () => {
  const library = validateLibrary(asLegacy(emptyLibrary()));
  const own = library.folders[0];
  const study = createFolder(library, '研究用');
  const imported = createFolder(library, '棋譜集');
  const book = createBook(library, '基本形', study.id);
  assert.deepEqual(names(library), ['自分の定跡', '研究用', '棋譜集']);
  moveLibraryItem(library, { kind: 'folder', id: study.id }, {
    parentId: null, before: { kind: 'folder', id: own.id },
  });
  assert.deepEqual(names(library), ['研究用', '自分の定跡', '棋譜集']);
  renameFolder(library, own.id, '自分の研究');
  moveFolder(library, own.id, study.id);
  assert.deepEqual(names(library, study.id), ['基本形', '自分の研究']);
  assert.equal(book.folderId, study.id);
  assert.throws(() => moveFolder(library, study.id, own.id), /子フォルダ/);
  moveFolder(library, own.id, null);
  removeFolder(library, own.id);
  assert.deepEqual(names(library), ['研究用', '棋譜集']);
  removeFolder(library, imported.id);
  assert.deepEqual(validateLibrary(JSON.stringify(library)), library,
    'a removed or renamed former root is not recreated on restore');
});

test('new empty libraries and migrated backups never acquire another implicit wrapper', () => {
  const empty = emptyLibrary();
  assert.equal(empty.folderLayoutVersion, 1);
  assert.deepEqual(validateLibrary(empty), empty);
  const migrated = validateLibrary(asLegacy(empty));
  assert.deepEqual(names(migrated), ['自分の定跡']);
  const sibling = createFolder(migrated, 'ほかの定跡');
  createBook(migrated, '直置きの定跡');
  const restored = validateLibrary(JSON.stringify(migrated));
  assert.deepEqual(restored, migrated);
  assert.equal(restored.folders.find(folder => folder.id === sibling.id).parentId, null);
  assert.deepEqual(names(restored), ['自分の定跡', 'ほかの定跡', '直置きの定跡']);
});

test('unsupported folder layouts and invalid legacy structures reject without changing data', () => {
  const { library: legacy } = oldWorkspace();
  for (const value of [null, 0, 2, '1', false, {}, -1]) {
    const invalid = { ...structuredClone(legacy), folderLayoutVersion: value };
    const before = structuredClone(invalid);
    assert.throws(() => validateLibrary(invalid), /フォルダ構造/);
    assert.deepEqual(invalid, before);
  }
  const invalid = structuredClone(legacy);
  invalid.folders[0].parentId = invalid.folders[0].id;
  const before = structuredClone(invalid);
  assert.throws(() => validateLibrary(invalid), /循環/);
  assert.deepEqual(invalid, before);
});

function memoryDatabase(initial) {
  let stored = structuredClone(initial), writes = 0, attempts = 0, failWrites = false;
  const database = {
    close() {},
    transaction() {
      const transaction = {
        objectStore() {
          return {
            get() {
              const request = { result: structuredClone(stored) };
              queueMicrotask(() => transaction.oncomplete?.());
              return request;
            },
            put(snapshot) {
              attempts++;
              queueMicrotask(() => {
                if (failWrites) {
                  transaction.error = new Error('保存テストの書き込み失敗');
                  transaction.onabort?.();
                } else {
                  stored = structuredClone(snapshot); writes++;
                  transaction.oncomplete?.();
                }
              });
            },
          };
        },
      };
      return transaction;
    },
  };
  return {
    indexedDB: {
      open() {
        const request = { result: database };
        queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    },
    read: () => structuredClone(stored),
    get writes() { return writes; },
    get attempts() { return attempts; },
    failWrites: value => { failWrites = value; },
  };
}

test('loading old saved data persists the migration once before exposing stable folder IDs', async t => {
  const previous = globalThis.indexedDB;
  t.after(() => { if (previous === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = previous; });
  const { library: old } = oldWorkspace();
  const storage = memoryDatabase(old);
  globalThis.indexedDB = storage.indexedDB;
  const { loadLibrary } = await import('../dist/js/model.js?root-folders-persist');
  const first = await loadLibrary();
  assert.equal(storage.writes, 1);
  assert.deepEqual(storage.read(), first);
  const second = await loadLibrary();
  assert.equal(storage.writes, 1, 'already migrated storage does not get another write');
  assert.deepEqual(second, first);
});

test('failed migration persistence leaves the original saved workspace intact and retryable', async t => {
  const previous = globalThis.indexedDB;
  t.after(() => { if (previous === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = previous; });
  const { library: old } = oldWorkspace();
  const storage = memoryDatabase(old);
  storage.failWrites(true);
  globalThis.indexedDB = storage.indexedDB;
  const { loadLibrary } = await import('../dist/js/model.js?root-folders-retry');
  await assert.rejects(loadLibrary(), /書き込み失敗/);
  assert.equal(storage.writes, 0);
  assert.deepEqual(storage.read(), old);
  storage.failWrites(false);
  const loaded = await loadLibrary();
  assert.equal(storage.attempts, 2);
  assert.equal(storage.writes, 1);
  assert.deepEqual(names(loaded), ['自分の定跡']);
  assert.deepEqual(storage.read(), loaded);
});
