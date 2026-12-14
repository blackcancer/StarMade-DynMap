import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
const directory = path.resolve(process.argv[2]);
const manifest = JSON.parse(await readFile(path.join(directory, 'release.json'), 'utf8'));
if (!Object.keys(manifest.files).length) throw Error('Empty release manifest');
for (const [name, expected] of Object.entries(manifest.files)) {
  const filename = path.resolve(directory, name);
  if (!filename.startsWith(directory + path.sep)) throw Error('Invalid manifest path');
  const actual = createHash('sha256').update(await readFile(filename)).digest('hex');
  if (actual !== expected) throw Error(`Release checksum mismatch: ${name}`);
}
console.log(`Verified ${manifest.version}: ${directory}`);
