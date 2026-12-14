import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {FactionManager} from 'starmade-decoder';
import {coordinateKey,systemOf} from './map-view.js';
import {validSector} from './navigation.js';

export async function readNetwork(query,directory,world){
  const read=async sql=>(await query.executeParameterizedQuery(sql,[])).rows;
  const gates=await read('SELECT FROM_X,FROM_Y,FROM_Z,TO_X,TO_Y,TO_Z,TYPE,PERMISSION FROM FTL ORDER BY ID FETCH FIRST 5000 ROWS ONLY');
  const links=[];
  for(const [x,y,z,u,v,w,type,permission] of gates){
    const from={x,y,z},to={x:u,y:v,z:w};
    if(permission!==0||![0,1].includes(type)||!validSector(from)||!validSector(to)||coordinateKey(from)===coordinateKey(to))continue;
    links.push({from,to,type});
  }
  const trades=await read(`SELECT DISTINCT A.SEC_X,A.SEC_Y,A.SEC_Z,B.SEC_X,B.SEC_Y,B.SEC_Z
    FROM TRADE_HISTORY H JOIN TRADE_NODES A ON H.FROM_ID=A.ID JOIN TRADE_NODES B ON H.TO_ID=B.ID
    WHERE H.SUCCESS=TRUE FETCH FIRST 5000 ROWS ONLY`);
  const trade=trades.map(([x,y,z,u,v,w])=>({from:{x,y,z},to:{x:u,y:v,z:w}}));
  const owners=await read('SELECT X,Y,Z,OWNER_FACTION FROM SYSTEMS WHERE OWNER_FACTION<>0');
  let relations=[];
  const names={};
  try{
    const factions=FactionManager.fromBuffer(await readFile(join(directory,'server-database',world,'FACTIONS.fac')),{maxInputBytes:16*1024*1024});
    relations=factions.relations.map(({factionA:a,factionB:b,relation:code})=>({a,b,code}));
    for(const [id,faction] of factions.factions)names[id]=faction.name;
  }catch{ /* Missing diplomacy must not imply neutral relations. */ }
  return {links,trade,owners,relations,names};
}

export function networkView(network,access){
  const {links,trade,relations,names}=network;
  if(!access)return {links,trade,relations,names};
  const known=new Set([access.faction]);
  for(const [x,y,z,id] of network.owners)if(access.systems.has(coordinateKey({x,y,z})))known.add(id);
  const discovered=p=>access.systems.has(coordinateKey(systemOf(p)));
  return {links:links.filter(l=>discovered(l.from)&&discovered(l.to)),trade:[],faction:access.faction,
    relations:relations.filter(r=>known.has(r.a)&&known.has(r.b)),
    names:Object.fromEntries(Object.entries(names).filter(([id])=>known.has(Number(id))))};
}
