import {parentPort,workerData} from 'node:worker_threads';
import {generateLodLevels} from './lod-generator.js';
import {SegmentCache} from './segment-cache.js';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {meshParts} from './mesh-wire.js';

const {definitions,runtime,adaptive,lowMemory}=workerData;
const cache=new SegmentCache(lowMemory?12*1024**2:undefined,adaptive);
parentPort.on('message',async ({sources,recipe,requested,output})=>{
  try {
    cache.reused=0;
    const levels=await generateLodLevels(sources,undefined,definitions,recipe,runtime,requested,cache);

    for(const key of Object.keys(levels)){
      const parts=key==='blocks'?levels[key]:adaptive?meshParts(levels[key]):[new TextEncoder().encode(JSON.stringify(levels[key]))];
      const hash=createHash('sha256');
      for(const part of parts)hash.update(part);
      await writeFile(output[key],parts,{flag:'wx'});
      levels[key]={digest:hash.digest('hex')};
    }
    parentPort.postMessage({levels,reused:cache.reused});
  }catch(error){
    parentPort.postMessage({error:error.message});
  }
});
