import { readdir, open } from 'node:fs/promises';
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
  const header=Buffer.alloc(16388),version=Buffer.alloc(1);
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
      // A scan only needs the slot table and the version byte. Reuse
      // the buffers across blueprints instead of reading whole SMD3 regions.
      for (const file of files) {
        const handle=await open(file,'r');
        try {
          if((await handle.read(header,0,header.length,0)).bytesRead!==header.length)continue;
          for(let slot=0;slot<4096;slot++){
            const offset=header.readInt16BE(4+slot*4),size=header.readUInt16BE(6+slot*4);
            if(offset<=0||!size)continue;
            const {bytesRead}=await handle.read(version,0,1,16388+(offset-1)*49152);
            if(bytesRead && version[0]>=2 && version[0]<=7)supported.push(file);
            break;
          }
        }finally{await handle.close();}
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
