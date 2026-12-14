import { readFile } from 'node:fs/promises';
import path from 'node:path';

const integer = (value, min, max, name) => {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(`Invalid configuration: ${name}`);
  return value;
};
const text = (value, pattern, name) => {
  if (typeof value !== 'string' || !pattern.test(value)) throw new TypeError(`Invalid configuration: ${name}`);
  return value;
};

/** Resolve and validate the operator's file before opening the world or HTTP listener. */
export async function loadConfig(filename) {
  const file = path.resolve(filename);
  const raw = JSON.parse(await readFile(file, 'utf8'));
  const root = path.dirname(file);
  const directory = path.resolve(root, text(raw.game.directory, /^.+$/, 'game.directory'));
  const cacheDir = path.resolve(root, text(raw.lod.cacheDirectory, /^.+$/, 'lod.cacheDirectory'));
  const databaseCacheDir = path.resolve(root, text(raw.database.cacheDirectory, /^.+$/, 'database.cacheDirectory'));
  if ([cacheDir, databaseCacheDir].some(cache => cache === directory || cache.startsWith(`${directory}${path.sep}`))) throw new RangeError('Caches must be outside the game directory');
  const textureTileSize = integer(raw.render.textureTileSize, 64, 256, 'render.textureTileSize');
  if (![64, 128, 256].includes(textureTileSize)) throw new RangeError('Invalid render.textureTileSize');
  const assets = {};
  for (const [name, relative] of Object.entries(raw.assets)) {
    text(name, /^[a-z][a-z0-9-]{0,63}$/, 'asset name');
    text(relative, /^[^\0]+\.(png|jpg|jpeg|xml|material)$/, 'asset path');
    const target = path.resolve(directory, relative);
    if (!target.startsWith(`${directory}${path.sep}`)) throw new RangeError('Asset must be inside the game directory');
    assets[name] = target;
  }
  return {
    texturePack: text(raw.render.texturePack, /^[\w-]{1,64}$/, 'render.texturePack'),
    textureTileSize,
    host: text(raw.server.host, /^[a-zA-Z0-9.:[\]-]+$/, 'server.host'),
    port: integer(raw.server.port, 1, 65535, 'server.port'),
    publicDir: path.resolve(root, text(raw.server.publicDirectory, /^.+$/, 'server.publicDirectory')),
    starmadeDir: directory,
    feedDir: path.resolve(root,text(raw.game.feedDirectory ?? raw.game.directory,/^.+$/,'game.feedDirectory')),
    world: text(raw.game.world, /^[\w-]{1,64}$/, 'game.world'),
    sectorSize: integer(raw.game.sectorSize, 100, 1000000, 'game.sectorSize'),
    title: text(raw.map.title, /^[^\0]{1,80}$/, 'map.title'),
    refreshMs: integer(raw.map.refreshMs, 1000, 300000, 'map.refreshMs'),
    cacheDir,
    cacheBudget: integer(raw.lod.cacheMiB??4096,1,1048576,'lod.cacheMiB')*1024**2,
    scanMs: integer(raw.lod.scanMs, 1000, 300000, 'lod.scanMs'),
    databaseCacheDir,
    databaseRefreshMs: integer(raw.database.refreshMs, 1000, 300000, 'database.refreshMs'),
    assets
  };
}

/** Only public display values and opaque asset URLs are sent to the browser. */
export function publicConfig(config) {
  return { texturePack: config.texturePack, textureTileSize: config.textureTileSize, title: config.title, world: config.world, sectorSize: config.sectorSize, refreshMs: config.refreshMs, databaseRefreshMs: config.databaseRefreshMs,
    assets: Object.fromEntries(Object.keys(config.assets).map(name => [name, `/assets/${name}`])) };
}
