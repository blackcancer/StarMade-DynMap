import {listen} from '../src/blocks-worker.js';
import {executeBakeJob,bakeTransfers} from 'starmade-3d';

if(self.location?.search==='?bake'){
  self.onmessage=async({data})=>{
    try{
      const result=await executeBakeJob(data);
      self.postMessage(result,bakeTransfers(result));
    }catch(error){setTimeout(()=>{throw error;});}
  };
}else listen(self);
