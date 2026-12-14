import {parentPort,workerData} from 'node:worker_threads';
import {watchChanges} from '../node_modules/starmade-db/dist/sdk/Changes.js';
import {watchLiveWorld} from '../node_modules/starmade-db/dist/sdk/LiveWorld.js';

const post=event=>parentPort.postMessage(event);
const tables=['ENTITIES','SECTORS','SYSTEMS','VISIBILITY','PLAYERS','FTL','TRADE_HISTORY','TRADE_NODES'];
let retry,subscription;
async function journal(){
  try{
    subscription=await watchChanges({...workerData,tables},batch=>{
      const available=batch.reason!=='gap';
      post({type:'journal',available,dirty:available});
    });
    post({type:'journal',available:true,dirty:true});
  }catch{
    post({type:'journal',available:false,dirty:false});
    retry=setTimeout(journal,3000);
  }
}
await journal();

const live=await watchLiveWorld({...workerData,starmadeDir:workerData.feedDir,kinds:['entity','player'],staleMs:5000},post);
parentPort.once('message',async()=>{
  clearTimeout(retry);
  subscription?.close();
  live.close();
  await Promise.allSettled([subscription?.done,live.done]);
  parentPort.close();
});
