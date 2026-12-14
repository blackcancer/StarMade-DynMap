import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const allowed = new Set(['.properties', '.script', '.data', '.backup', '.log']);
/** A stable set of file identities detects checkpoint and journal changes during copying. */
export async function databaseStamp(starmadeDir, world) {
  const directory = path.join(starmadeDir, 'server-database', world, 'index');
  const names = (await readdir(directory)).filter(name => allowed.has(name)).sort();
  if (!names.includes('.properties') || !names.includes('.script')) throw new Error('Database files unavailable');
  const files = [];
  for (const name of names) {
    const file = path.join(directory, name), info = await stat(file, { bigint: true });
    if (!info.isFile()) throw new Error('Invalid database source');
    files.push({ name, file, size: String(info.size), modified: String(info.mtimeNs), inode: String(info.ino) });
  }
  return { files, identity: JSON.stringify(files) };
}

/** Recovery writes only to this owned copy. A changed source aborts publication. */
export async function captureDatabase(starmadeDir, world, cacheDir, copy = copyFile) {
  const before = await databaseStamp(starmadeDir, world);
  await mkdir(cacheDir, { recursive: true });
  const root = await mkdtemp(path.join(cacheDir, 'snapshot-'));
  try {
    const index = path.join(root, 'server-database', world, 'index'); await mkdir(index, { recursive: true });
    for (const source of before.files) await copy(source.file, path.join(index, source.name));
    const after = await databaseStamp(starmadeDir, world);
    if (before.identity !== after.identity) throw new Error('Database changed while copying');
    return { directory: root, identity: before.identity, capturedAt: new Date().toISOString() };
  } catch (error) { await rm(root, { recursive: true, force: true }); throw error; }
}
