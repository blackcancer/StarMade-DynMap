import {constants,open,mkdir,rename,writeFile,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

// The SDK validates full player rows. Constant redactions satisfy the wire format only.
// Tracking immediately projects these rows to sector and faction.
function entities({version,state,world,epoch,seq,at,rows}){
  return {version,state,world,epoch,seq,at,events:[],rows:rows.filter(r=>r.kind==='player').map(
    ({kind,id,sector,faction,carrier})=>({kind,id,sector,faction,carrier:carrier&&{id:carrier.id,sectors:carrier.sectors},health:0,credits:'0',kills:0,deaths:0,ping:0})
  ).concat(rows.filter(r=>r.kind==='entity').map(
    ({kind,id,uid,sector,position,faction,entityType,runtimeId,docked,status:{blocks,overheating,stealth}})=>
      ({kind,id,uid,sector,position,faction,entityType,runtimeId,docked,status:{blocks,overheating,stealth}})))};
}
// Run under the game's account. Readers reject expired samples using the original timestamp.
export function relay(input,output){
  const revisions=new Map();
  async function publish(folder,file,select){
    const path=folder+'/'+file;
    try{
      const handle=await open(input+'/'+path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat({bigint:true});
        if(!stat.isFile()||stat.size>8388608n)return false;
        const rev=[stat.ino,stat.mtimeNs,stat.size].join('/');
        if(revisions.get(path)===rev)return true;
        const frame=select(JSON.parse(await handle.readFile('utf8')));
        await mkdir(output+'/'+folder,{recursive:true,mode:0o750});
        const tmp=output+'/'+folder+'/'+randomUUID();
        try{
          await writeFile(tmp,JSON.stringify(frame),{flag:'wx',mode:0o640});
          await rename(tmp,output+'/'+path);
        }finally{await rm(tmp,{force:true});}
        revisions.set(path,rev);
        return true;
      }finally{await handle.close();}
    }catch{return false;}
  }
  return ()=>Promise.all([publish('StarMadeDB','world.json',entities)]);
}
