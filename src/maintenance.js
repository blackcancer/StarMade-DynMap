import {lstat,readdir,rmdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';

const day=86400000;
const digest=/^[0-9a-f]{64}$/;
const generated=/^(?:0|1|2|4|blocks|manifest)\.(?:json|bin|[0-9a-f-]{36}\.tmp)$/;
async function directories(parent){
  return (await readdir(parent,{withFileTypes:true}))
    .filter(d=>d.isDirectory()&&digest.test(d.name)).map(d=>join(parent,d.name));
}

// The active set is a floor, not a budget to evict and regenerate in a loop.
export async function trimLods(root,active,budget){
  const retired=[];
  let total=0,removed=0,freed=0;
  for(const key of await directories(root)){
    for(const dir of await directories(key)){
      const files=await readdir(dir,{withFileTypes:true});
      if(files.some(f=>!f.isFile()||!generated.test(f.name)))continue;
      let bytes=0;
      for(const file of files)bytes+=(await lstat(join(dir,file.name))).size;
      total+=bytes;
      if(active.has(dir))continue;
      const age=Date.now()-(await lstat(dir)).mtimeMs;
      if(age>=day)retired.push({dir,files,bytes,age});
    }
  }
  for(const {dir,files,bytes,age} of retired.sort((a,b)=>b.age-a.age)){
    if(age<7*day&&total-freed<=budget)break;
    for(const file of files)await unlink(join(dir,file.name));
    await rmdir(dir);
    removed++;freed+=bytes;
  }
  return {removed,freed};
}
