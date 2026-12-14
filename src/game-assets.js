import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.xml': 'application/xml; charset=utf-8', '.material': 'text/plain; charset=utf-8' };

/** Explicit configuration allowlist; game files and symlinks outside this root cannot be served. */
export class GameAssets {
  constructor(config) { this.config = config; }
  async read(name) {
    const file = this.config.assets[name];
    if (!file) return null;
    const root = await realpath(this.config.starmadeDir);
    const target = await realpath(file);
    if (!target.startsWith(`${root}${path.sep}`)) throw new RangeError('Asset is outside the game directory');
    const info = await stat(target);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new RangeError('Invalid game asset');
    return { bytes: await readFile(target), type: types[path.extname(target)] };
  }
}
