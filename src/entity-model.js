import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const regionName = /^ENTITY_(?:SHIP|SPACESTATION|SHOP|PLANET|PLANETICO|FLOATINGROCKMANAGED|PLANETCORE|PLANETSEGMENT|FLOATINGROCK|ASTEROID|CREATURE|VEHICLE|SUN|BLACKHOLE|PLAYERCHARACTER)_(.+)\.-?\d+\.-?\d+\.-?\d+\.smd3$/;

export async function entityModelCatalog(worldDir) {
  const root = path.join(worldDir, 'DATA');
  const names = await readdir(root).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const byUid = new Map();
  for (const name of names) {
    const match = regionName.exec(name);
    if (!match) continue;
    const files = byUid.get(match[1]) ?? [];
    files.push(path.join(root, name));
    byUid.set(match[1], files);
  }
  return byUid;
}

export async function blueprintModelCatalog(worldDir) {
  const root = path.join(worldDir, 'npcFactions');
  const catalog = new Map();
  for (const faction of await readdir(root).catch(error => { if (error.code === 'ENOENT') return []; throw error; })) {
    const blueprints = path.join(root, faction, 'blueprints');
    let names;
    try { names = await readdir(blueprints); } catch { continue; }
    for (const name of names) {
      const data = path.join(blueprints, name, 'DATA');
      let files;
      try { files = (await readdir(data)).filter(file => file.endsWith('.smd3')).map(file => path.join(data, file)); }
      catch { continue; }
      const supported = [];
      for (const file of files) {
        const bytes = await readFile(file);
        if (bytes.length < 16388) continue;
        for (let slot = 0; slot < 4096; slot++) {
          const offset = bytes.readInt16BE(4 + slot * 4), size = bytes.readUInt16BE(6 + slot * 4);
          if (!offset || !size) continue;
          const version = bytes[16388 + (offset - 1) * 49152];
          if (version >= 2 && version <= 7) supported.push(file);
          break;
        }
      }
      if (supported.length) {
        // Old NPC folders can contain timestamped copies of the same regions.
        const prefix = file => path.basename(file).replace(/\.-?\d+\.-?\d+\.-?\d+\.smd3$/, '');
        supported.sort();
        catalog.set(name, supported.filter(file => prefix(file) === prefix(supported[0])));
      }
    }
  }
  return catalog;
}
