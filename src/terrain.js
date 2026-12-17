import {fragment} from '../client/worldgen.js';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {deflateRawSync,inflateRawSync} from 'node:zlib';

// Runs only in the queued model worker. Transfer occupied cells, not 32³ empty arrays.
async function generate({type,seed,gen,side,radius,bounds}, {game,classes}) {
  const cp=[classes,path.join(game,'StarMade.jar'),path.join(game,'lib','*')].join(path.delimiter);
  const bytes=type===4 ? Buffer.from(await fragment({seed,gen,side,radius,bounds})) : execFileSync('java',['-XX:-UsePerfData','-Xmx768m','--enable-native-access=ALL-UNNAMED',
    '-cp',cp,'WorldBlocks',game,String(type),seed,String(gen),String(side),String(radius),bounds.join(',')],
    {cwd:classes,timeout:90000,maxBuffer:19000000,stdio:['ignore','pipe','pipe']});
  if (!bytes.length || bytes.length%12) throw Error('Empty or incomplete StarMade terrain');
  return bytes;
}

// Retain compact records across zoom levels, never the expanded terrain.
async function records(recipe,runtime,cache,run){
  const key=JSON.stringify(recipe);
  const old=cache.terrainRecords.get(key);
  if(old)return inflateRawSync(old);
  const bytes=await run(recipe,runtime);
  const packed=deflateRawSync(bytes,{level:1});
  if(packed.length<=cache.terrainLimit){
    while(cache.terrainBytes+packed.length>cache.terrainLimit){
      const oldest=cache.terrainRecords.keys().next().value;
      cache.terrainBytes-=cache.terrainRecords.get(oldest).length;
      cache.terrainRecords.delete(oldest);
    }
    cache.terrainBytes+=packed.length;
    cache.terrainRecords.set(key,packed);
  }
  return bytes;
}

export async function terrain(recipe,runtime,cache,run=generate){
  const bytes=await (cache?.typed ? records(recipe,runtime,cache,run) : run(recipe,runtime));
  const segments=new Map();
  for(let offset=0;offset<bytes.length;offset+=12){
    const x=bytes.readInt16BE(offset)*32,y=bytes.readInt16BE(offset+2)*32,z=bytes.readInt16BE(offset+4)*32;
    const key=x+','+y+','+z;
    if(!segments.has(key))segments.set(key,cache?.typed
      ? {x,y,z,words:new Uint32Array(32768)} : {x,y,z,blocks:[],blockCount:0});
    const segment=segments.get(key);
    const index=bytes.readUInt16BE(offset+6),type=bytes.readUInt16BE(offset+8);
    const orientation=bytes[offset+10],active=Boolean(bytes[offset+11]);
    if(segment.words)segment.words[index]=type|(127<<13)|(Number(active)<<20)|(orientation<<21);
    else{
      segment.blocks[index]={type,hp:127,orientation,active};
      segment.blockCount++;
    }
  }
  for(const s of segments.values())if(s.words)s.digest=createHash('sha256').update(s.words).digest('hex');
  return [...segments.values()];
}
