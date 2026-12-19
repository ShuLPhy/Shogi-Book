import test from 'node:test';
import assert from 'node:assert/strict';
import {readClipboardText, createImportGate} from '../dist/js/clipboard-import.js';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
};

test('clipboard reading starts in the click turn and preserves the exact text', async () => {
  const pending = deferred(), calls = [];
  const clipboard = {readText() { calls.push(this); return pending.promise; }};
  const reading = readClipboardText(clipboard);
  assert.deepEqual(calls, [clipboard], 'No permission preflight or await may precede readText.');
  const record = '\uFEFF先手：先手さん\r\n後手：後手さん\r\n 1 ７六歩(77)\r\n';
  pending.resolve(record);
  assert.equal(await reading, record);
});

test('unavailable clipboard access directs the user to manual paste', async () => {
  for (const clipboard of [undefined, null, {}, {readText: false}]) {
    await assert.rejects(readClipboardText(clipboard), /この環境.*入力欄に直接貼り付け/);
  }
});

test('permission rejection and synchronous read errors retain a usable manual fallback', async () => {
  const denied = new DOMException('Clipboard permission denied', 'NotAllowedError');
  await assert.rejects(readClipboardText({readText: () => Promise.reject(denied)}), /読み取れませんでした.*入力欄に直接貼り付け/);
  await assert.rejects(readClipboardText({readText() { throw new Error('Native API failed'); }}), /読み取れませんでした.*入力欄に直接貼り付け/);
});

test('empty or non-text clipboard contents are rejected instead of replacing an input', async () => {
  for (const text of ['', ' \t\r\n　', null, undefined]) {
    await assert.rejects(readClipboardText({readText: async () => text}), /棋譜のテキストがありません/);
  }
});

test('a later import wins when earlier asynchronous work completes last', async () => {
  const gate = createImportGate(() => true), first = deferred(), second = deferred(), applied = [];
  const run = async request => {
    const isCurrent = gate.begin();
    const value = await request.promise;
    if (isCurrent()) applied.push(value);
  };
  const firstRun = run(first), secondRun = run(second);
  second.resolve('newer file');
  await secondRun;
  first.resolve('older clipboard');
  await firstRun;
  assert.deepEqual(applied, ['newer file']);
});

test('closing or replacing a dialog discards its pending clipboard result', async () => {
  const dialog = {}, replacement = {};
  let currentDialog = dialog;
  const gate = createImportGate(() => currentDialog === dialog);
  const pending = deferred(), isCurrent = gate.begin(), applied = [];
  const reading = pending.promise.then(text => { if (isCurrent()) applied.push(text); });
  currentDialog = null;
  assert.equal(isCurrent(), false);
  currentDialog = replacement;
  pending.resolve('old dialog text');
  await reading;
  assert.deepEqual(applied, []);
});

test('editing text cancels pending reads and allows a subsequent explicit request', async () => {
  const gate = createImportGate(() => true), pending = deferred();
  let text = 'existing draft';
  const isCurrent = gate.begin();
  const reading = pending.promise.then(value => { if (isCurrent()) text = value; });
  text = 'manual edit';
  gate.cancel();
  pending.resolve('outdated clipboard');
  await reading;
  assert.equal(text, 'manual edit');
  assert.equal(isCurrent(), false);
  const next = gate.begin();
  assert.equal(next(), true);
  gate.cancel();
  assert.equal(next(), false);
});
