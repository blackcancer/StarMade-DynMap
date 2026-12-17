import path from 'node:path';
import {lstat, readFile, readdir, realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {readFrom, registerAllFactories} from 'starmade-decoder';
registerAllFactories();

export async function planFolder(world, relative) {
  const root = path.resolve(world,'../..');
  if (!/^\.\/(?:blueprints(?:-npc|-default|-stations|-terrain)?\/|server-database\/[^/]+\/npcFactions\/).*DATA\/$/.test(relative) ||
      relative.includes('..') || (relative.startsWith('./server-database/') && !relative.startsWith('./server-database/'+path.basename(world)+'/'))) return null;
  const dir = path.resolve(root,relative);
  return await realpath(dir).catch(()=>null) === dir ? dir : null;
}

// Slot 24 of the s3 controller is the actual path + region prefix, including rail children.
export async function worldPlans(world, actual, rows) {
  const files = new Map(), links = Object.create(null);
  for (const name of await readdir(world)) {
    const uid = /^ENTITY_(?:SHIP|SPACESTATION)_(.+)\.ent$/.exec(name)?.[1];
    if (!uid || actual.has(uid)) continue;
    try {
      const file = path.join(world,name), info = await lstat(file);
      if (!info.isFile() || info.size > 16777216) continue;
      const root = readFrom(await readFile(file),{maxInputBytes:16777216});
      const controller = root.name==='s3' ? root : root.value.find(t=>t.name==='s3');
      const reference = controller.value[24].value;
      if (!Array.isArray(reference)) continue;
      const [folder,prefix] = reference.map(tag=>tag.value);
      const key = 'ref-'+createHash('sha256').update(JSON.stringify([folder,prefix])).digest('hex');
      if (!files.has(key)) {
        const dir = await planFolder(world,folder);
        if (!dir) continue;
        const regions = (await readdir(dir)).filter(n=>n.replace(/\.-?\d+\.-?\d+\.-?\d+\.smd3$/,'')===prefix && n.endsWith('.smd3'));
        if (!regions.length) continue;
        files.set(key,regions.map(n=>path.join(dir,n)));
      }
      links[uid]=key;
    } catch { /* Missing or incomplete saves are retried on the next scan. */ }
  }
  for (const [uid,type,seed,gen,bounds] of rows) {
    if (actual.has(uid) || links[uid] || !/^-?\d+$/.test(seed)) continue;
    if (!bounds || !bounds.every(Number.isSafeInteger) || bounds.some(v=>Math.abs(v)>128)) continue;
    let side=0,radius=0;
    if(type===4){
      const parts=/^(-?\d+_-?\d+_-?\d+)_(\d+)_\d+$/.exec(uid);
      if(!parts) continue;
      side=Number(parts[2]);
      try {
        const core=readFrom(await readFile(path.join(world,'ENTITY_PLANETCORE_'+parts[1]+'.ent')));
        radius=core.value[0].value[1].value;
        if(!Number.isFinite(radius)) continue;
      } catch {continue;}
    }
    if(type===8){
      const match=/^SIDE_(\d+)_/.exec(uid);
      if(!match) continue;
      side=Number(match[1]);
    }
    const key='terrain:'+JSON.stringify({version:type===4?3:2,type,seed,gen,bounds,side,radius});
    links[uid]=key;
    files.set(key,[]);
  }
  return {files,links};
}
