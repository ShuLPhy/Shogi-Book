// Give each complete application release its own offline cache.
// Include the worker logic, normalizing only the generated revision field.
import {createHash} from 'node:crypto';
import {readFile, writeFile, readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const revisionPattern = /const CACHE_REVISION = '[^']+';/;
async function filesIn(directory, prefix = '') {
  const entries = await readdir(directory, {withFileTypes: true});
  const paths = [];
  for (const entry of entries) {
    if (entry.name.startsWith('_qa') || entry.name.startsWith('.')) continue;
    const relative = prefix + entry.name;
    if (entry.isDirectory()) paths.push(...await filesIn(path.join(directory, entry.name), relative + '/'));
    else if (entry.isFile()) paths.push(relative);
    else throw new Error(`公開用ファイルにリンクは使用できません: ${relative}`);
  }
  return paths.sort();
}
const workerPath = path.join(root, 'sw.js');
const worker = await readFile(workerPath, 'utf8');
if (!revisionPattern.test(worker)) throw new Error('sw.js のキャッシュ版数が見つかりません。');
const hash = createHash('sha256');
const files = await filesIn(root);
for (const file of files) {
  let bytes = await readFile(path.join(root, file));
  if (file === 'sw.js') bytes = Buffer.from(worker.replace(revisionPattern, "const CACHE_REVISION = '__BUILD__';"));
  hash.update(file).update('\0').update(bytes).update('\0');
}
const revision = hash.digest('hex').slice(0, 20);
const nextWorker = worker.replace(revisionPattern, `const CACHE_REVISION = '${revision}';`);
if (process.argv.includes('--check')) {
  if (nextWorker !== worker) throw new Error('配布ファイルが変更されています。npm run build を実行してください。');
} else if (nextWorker !== worker) {
  await writeFile(workerPath, nextWorker);
}
console.log(`Offline release ${revision}: ${files.length} files`);
