import {readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testRoot = path.join(root, 'tests');

async function collectTests(directory) {
  const entries = await readdir(directory, {withFileTypes: true});
  const paths = await Promise.all(entries.map(async (entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectTests(fullPath);
    return entry.isFile() && entry.name.endsWith('.test.ts') ? [fullPath] : [];
  }));
  return paths.flat();
}

const files = (await collectTests(testRoot)).sort();
if (files.length === 0) {
  console.error('No TypeScript test files were found under tests/.');
  process.exit(1);
}

const relativeFiles = files.map((file) => path.relative(root, file));
console.log(`Running ${relativeFiles.length} test files.`);
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...relativeFiles], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
