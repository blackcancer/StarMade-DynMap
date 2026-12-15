import { createHash } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { generateLodLevels } from './lod-generator.js';

try {
  const levels=await generateLodLevels(workerData.sources, undefined, workerData.definitions, workerData.recipe, workerData.runtime);
  const transfers=[];
  for(const key of Object.keys(levels)){
    const body=new TextEncoder().encode(JSON.stringify(levels[key]));
    levels[key]={body,digest:createHash('sha256').update(body).digest('hex')};
    transfers.push(body.buffer);
  }
  parentPort.postMessage({levels},transfers);
} catch (error) {
  parentPort.postMessage({ error: error.message });
}
