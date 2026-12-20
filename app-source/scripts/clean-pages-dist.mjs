import {readdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

const target = path.resolve(process.argv[2] ?? 'dist');
const textExtensions = new Set(['.css', '.html', '.js', '.json', '.svg', '.webmanifest', '.xml']);

async function clean(directory) {
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await clean(file);
      continue;
    }
    if (!entry.isFile() || !textExtensions.has(path.extname(entry.name).toLowerCase())) continue;
    const bytes = await readFile(file);
    if (bytes.includes(0)) continue;
    const text = bytes.toString('utf8');
    const normalized = text.split(/\r?\n/).map((line) => line.replace(/[ \t]+$/g, '')).join('\n').replace(/\n+$/g, '') + '\n';
    if (normalized !== text) await writeFile(file, normalized, 'utf8');
  }
}

await clean(target);
