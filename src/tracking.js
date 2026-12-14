import {Movement} from './movement.js';
import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import {Worker} from 'node:worker_threads';
import {randomUUID} from 'node:crypto';
import {withinMapWindow} from './map-view.js';

/** Shared by one map process, independent of browser sessions. */
export class Tracking {
  movement=new Movement();
  rows=new Map();
  players=new Map();
  // Keep the last clear sample separate from the authoritative admin feed.
  fixes=new Map();
  masked=new Map();
  // Only persist the last disclosed sample of masked contacts. Current live
  // rows and their status must never be serialized into this cache.
  async restore(file,world){
    this.cacheFile=file;
    this.world=world;
    this.pendingWrite=Promise.resolve();
    try{
      const data=JSON.parse(await readFile(file,'utf8'));
      if(data.world!==world)return;
      for(const [id,uid,fix] of data.contacts){
        this.masked.set(id,uid);
        if(fix)this.fixes.set(id,{...fix,id,uid});
      }
    }catch(error){if(error.code!=='ENOENT')throw error;}
  }
  persist(){
    const contacts=Array.from(this.masked,([id,uid])=>{
      const fix=this.fixes.get(id);
      return [id,uid,fix&&{at:fix.at,sector:fix.sector,position:fix.position,faction:fix.faction}];
    });
    const data=JSON.stringify({world:this.world,contacts});
    this.pendingWrite=this.pendingWrite.then(async()=>{
      const tmp=this.cacheFile+'.'+randomUUID();
      try{
        await writeFile(tmp,data,{mode:0o600,flag:'wx'});
        await rename(tmp,this.cacheFile);
        this.cacheError=false;
      }catch{
        this.cacheError=true;
        await rm(tmp,{force:true});
      }
    });
  }
  observe(row,at){
    this.movement.add(row);
    if(row.kind==='player'){
      this.players.set(row.id,{sector:row.sector,faction:row.faction});
      return;
    }
    const was=this.masked.get(row.id);
    this.rows.set(row.id,row);
    const flags=row.status?.stealth;
    if(this.masked.get(row.id)!==row.uid)this.masked.delete(row.id);
    if(this.fixes.get(row.id)?.uid!==row.uid)this.fixes.delete(row.id);
    if(flags?.jam || flags?.cloak)this.masked.set(row.id,row.uid);
    else if(flags?.jam===false&&flags.cloak===false)this.masked.delete(row.id);
    if(was!==this.masked.get(row.id))this.dirty=true;
    if(!this.masked.has(row.id))this.fixes.set(row.id,{...row,at});
  }
  hidden(id,uid){
    const value=this.masked.get(id);
    return !!value&&(value===uid||value.replace(/^ENTITY_[^_]+_/,'')===uid);
  }
  contact(entity){
    if(!this.hidden(entity.id,entity.uid))return this.apply(entity);
    const fix=this.fixes.get(entity.id);
    if(!fix)return null;
    const [x,y,z]=fix.sector;
    return {...entity,x,y,z,local:fix.position,faction:fix.faction,lastSeen:fix.at};
  }
  knownUids(systems){
    const visible=[];
    for(const id of this.masked.keys()){
      const fix=this.fixes.get(id);
      if(fix&&systems.has(fix.sector.map(n=>Math.floor(n/16)).join(':')))visible.push(fix.uid.replace(/^ENTITY_[^_]+_/,''));
    }
    return visible;
  }
  revision=randomUUID();
  listeners=new Set();
  live=false;
  journal=false;

  constructor(refresh){this.refresh=refresh;}

  start(starmadeDir,worldName,feedDir=starmadeDir){
    this.worker=new Worker(new URL('./tracking-worker.js',import.meta.url),{
      workerData:{starmadeDir,worldName,feedDir},execArgv:[]
    });
    this.exited=new Promise(resolve=>this.worker.once('exit',resolve));
    this.worker.on('message',event=>this.accept(event));
    this.worker.on('error',this.offline.bind(this));
  }
  offline(){
    this.journal=false;
    this.accept({type:'gap'});
  }
  accept(event){
    if(event.type==='journal'){
      this.journal=event.available;
      if(event.dirty)this.refresh();
      return;
    }
    this.movement.start(event);
    this.live=event.type!=='gap';
    if(event.type==='delta'){
      for(const change of event.changes){
        if(change.type==='leave'){
          this.movement.leave(change.before);
          (change.before.kind==='player'?this.players:this.rows).delete(change.before.id);
        }
        else this.observe(change.after,event.at);
      }
    }else{
      this.rows.clear();this.players.clear();
      if(this.live)for(const row of event.rows)this.observe(row,event.at);
    }
    if(this.cacheFile&&(this.dirty||this.cacheError)){
      this.dirty=false;
      this.persist();
    }
    this.notify();
  }
  notify(){
    this.revision=randomUUID();
    for(const done of this.listeners)done();
  }
  wait(since,timeout=12000){
    if(since!==this.revision)return;
    return new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);this.listeners.delete(done);resolve();};
      const timer=setTimeout(done,timeout);
      this.listeners.add(done);
    });
  }
  ids(view,restricted=false){
    const ids=[];
    const rows=restricted?new Map(this.rows):this.rows;
    if(restricted)for(const id of this.masked.keys()){
      const fix=this.fixes.get(id);
      if(fix)rows.set(id,fix);else rows.delete(id);
    }
    for(const row of rows.values()){
      const [x,y,z]=row.sector;
      if(withinMapWindow({x,y,z},view,view.radius))ids.push(row.id);
    }
    return ids;
  }
  apply(entity){
    const row=this.rows.get(entity.id);
    if(!row || (row.uid!==entity.uid && row.uid.replace(/^ENTITY_[^_]+_/,'')!==entity.uid))return entity;
    const [x,y,z]=row.sector;
    return {...entity,x,y,z,local:row.position,faction:row.faction,live:true,stealth:row.status?.stealth};
  }
  async close(){
    this.notify();
    this.worker?.postMessage('close');
    await this.exited;
    await this.pendingWrite;
  }
}
