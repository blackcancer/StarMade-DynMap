import {parentPort,workerData} from 'node:worker_threads';
import {generateLodLevels,fingerprint} from './lod-generator.js';
import {SegmentCache} from './segment-cache.js';
import {packMesh} from './mesh-wire.js';

const {definitions,runtime,adaptive}=workerData;
const cache=new SegmentCache(undefined,adaptive);
parentPort.on('message',async ({sources,recipe,requested})=>{
  try {
    cache.reused=0;
    const levels=await generateLodLevels(sources,undefined,definitions,recipe,runtime,requested,cache);
    const transfers=[];
    for(const key of Object.keys(levels)){
      const body=adaptive?packMesh(levels[key]):new TextEncoder().encode(JSON.stringify(levels[key]));
      levels[key]={body,digest:fingerprint(body)};
      transfers.push(body.buffer);
    }
    parentPort.postMessage({levels,reused:cache.reused},transfers);
  }catch(error){
    parentPort.postMessage({error:error.message});
  }
});
