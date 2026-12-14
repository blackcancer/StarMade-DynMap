import {execFileSync} from 'node:child_process';
import path from 'node:path';

// Runs only in the queued model worker. Transfer occupied cells, not 32³ empty arrays.
export function terrain({type,seed,gen,side,radius,bounds}, {game,classes}) {
  const cp=[classes,path.join(game,'StarMade.jar'),path.join(game,'lib','*')].join(path.delimiter);
  const bytes=execFileSync('java',['-XX:-UsePerfData','-Xmx768m','--enable-native-access=ALL-UNNAMED',
    '-cp',cp,'WorldBlocks',game,String(type),seed,String(gen),String(side),String(radius),bounds.join(',')],
    {cwd:classes,timeout:90000,maxBuffer:19000000,stdio:['ignore','pipe','pipe']});
  if (!bytes.length || bytes.length%12) throw Error('Empty or incomplete StarMade terrain');
  const segments=new Map();
  for(let offset=0;offset<bytes.length;offset+=12){
    const x=bytes.readInt16BE(offset)*32,y=bytes.readInt16BE(offset+2)*32,z=bytes.readInt16BE(offset+4)*32;
    const key=x+','+y+','+z;
    if(!segments.has(key))segments.set(key,{x,y,z,blocks:[],blockCount:0});
    const segment=segments.get(key);
    segment.blocks[bytes.readUInt16BE(offset+6)]={type:bytes.readUInt16BE(offset+8),hp:127,orientation:bytes[offset+10],active:Boolean(bytes[offset+11])};
    segment.blockCount++;
  }
  return [...segments.values()];
}
