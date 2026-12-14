import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {validSector} from './navigation.js';
import {coordinateKey} from './map-view.js';

const locks=new Map();
export function bookmarkScope(account,world,role){
  if(!Number.isSafeInteger(account.registryId))return;
  return createHash('sha256').update(JSON.stringify([world,role,account.registryId])).digest('hex');
}

function sanitize(items){
  if(!Array.isArray(items)||items.length>512)throw Error();
  const keys=new Set();
  return items.map(item=>{
    if(!validSector(item)||keys.has(coordinateKey(item)))throw Error();
    keys.add(coordinateKey(item));
    const {x,y,z}=item;
    const pin={x,y,z};
    for(const k of ['label','folder','note','color']){
      const value=item[k];
      if(value===undefined)continue;
      if(typeof value!=='string'||value.length>(k==='note'?240:40))throw Error();
      if(k==='color'&&!/^#[a-f0-9]{6}$/i.test(value))throw Error();
      pin[k]=value;
    }
    return pin;
  });
}

async function current(file){
  try{return JSON.parse(await readFile(file,'utf8'));}
  catch(error){
    if(error.code==='ENOENT')return {revision:0,items:[]};
    throw new Error('Cannot read bookmark store');
  }
}

export async function bookmarks(request,scope,root,send){
  if(!scope||request.headers['x-dynmap-profile']!==scope)return send(403,{error:'Profile required'});
  const dir=join(root,'bookmarks'),file=join(dir,scope+'.json');
  if(request.method==='GET')return send(200,await current(file));
  let revision,items;
  try{
    const chunks=[];
    let size=0;
    for await(const chunk of request){
      size+=chunk.length;
      if(size>524288)throw Error();
      chunks.push(chunk);
    }
    const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    revision=input.revision;
    items=sanitize(input.items);
  }catch{return send(400,{error:'Invalid bookmarks'});}
  const previous=locks.get(file);
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  locks.set(file,gate);
  await previous;
  try{
    const saved=await current(file);
    if(revision!==saved.revision)return send(409,saved);
    const next={revision:revision+1,items};
    await mkdir(dir,{recursive:true,mode:0o700});
    const tmp=join(dir,randomUUID()+'.tmp');
    try{
      await writeFile(tmp,JSON.stringify(next),{flag:'wx',mode:0o600});
      await rename(tmp,file);
    }finally{await rm(tmp,{force:true});}
    return send(200,next);
  }finally{
    release();
    if(locks.get(file)===gate)locks.delete(file);
  }
}
