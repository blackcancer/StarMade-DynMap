import {open,constants,readdir} from 'node:fs/promises';
import {parsePlayerCharacter,readFrom,TagType} from 'starmade-decoder';

export async function readPosition(file){
  try{
    const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const meta=await handle.stat();
      if(!meta.isFile()||meta.size>16*1024*1024)return null;
      const root=readFrom(await handle.readFile(),{maxInputBytes:16*1024*1024});
      // Decoder supplies zero for absent legacy sectors. Do not invent a position.
      if(root.getStruct()[3].getStruct()[3].type!==TagType.VECTOR3i)return null;
      const {sectorPosition,transformValues}=parsePlayerCharacter(root);
      return {...sectorPosition,local:transformValues.slice(12,15),savedAt:meta.mtime.toISOString()};
    }finally{await handle.close();}
  }catch{return null;}
}

export async function playerFiles(directory){
  const files=new Map();
  for(const entry of await readdir(directory,{withFileTypes:true}).catch(()=>[])){
    if(!entry.isFile()||!/^ENTITY_PLAYER(CHARACTER|STATE)_.+\.ent$/.test(entry.name))continue;
    const key=entry.name.toLowerCase();
    files.set(key,files.has(key)?null:directory+'/'+entry.name);
  }
  return files;
}

export async function playerContacts(directory,roster,tracking,cache=new Map()){
  const result=[];
  let files;
  const names=new Set(),duplicates=new Set();
  for(const [,name] of roster){
    const lower=name.toLowerCase();
    if(names.has(lower))duplicates.add(lower);
    names.add(lower);
  }
  for(const [key,name,faction] of roster){
    if(!/^[\w .#-]{1,128}$/.test(name))continue;
    const player={id:'player:'+key,type:'player',name};
    const live=tracking.players.get(String(key));
    if(live){
      const [x,y,z]=live.sector;
      result.push({...player,x,y,z,faction:live.faction,live:true});
    }else{
      files??=await playerFiles(directory);
      const file=files.get('entity_playercharacter_'+name.toLowerCase()+'.ent');
      if(!file||duplicates.has(name.toLowerCase()))continue;
      let saved=cache.get(file);
      if(!cache.has(file)){
        saved=await readPosition(file);
        cache.set(file,saved);
      }
      if(saved)result.push({...player,...saved,faction});
    }
  }
  return result;
}
