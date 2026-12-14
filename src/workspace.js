import {balancedLeg} from './balanced.js';
import {category,systemOf,coordinateKey} from './map-view.js';

// Every intermediate jump must land on an integer sector. Consume the largest
// remaining axis first if rounding a diagonal would exceed the ship's range.
export function planJumps(points,range,limit=64){
  if(!(range>=1&&Number.isFinite(range)))return null;
  const path=points.slice(0,1);
  for(const end of points.slice(1)){
    const balanced=balancedLeg(path.at(-1),end,range,limit-path.length);
    if(balanced&&balanced.length===Math.ceil(Math.hypot(...['x','y','z'].map(k=>end[k]-path.at(-1)[k]))/range)){
      path.push(...balanced);
      continue;
    }
    const offset=path.length;
    while(coordinateKey(path.at(-1))!==coordinateKey(end)){
      if(balanced&&path.length-offset>=balanced.length){
        path.splice(offset,path.length-offset,...balanced);
        break;
      }
      if(path.length>=limit)return null;
      const start=path.at(-1);
      const keys=['x','y','z'];
      const delta=keys.map(k=>end[k]-start[k]);
      const scale=Math.min(1,range/Math.hypot(...delta));
      const step=delta.map(n=>Math.round(n*scale));
      while(Math.hypot(...step)>range){
        const index=step.map(Math.abs).indexOf(Math.max(...step.map(Math.abs)));
        step[index]-=Math.sign(step[index]);
      }
      path.push(Object.fromEntries(keys.map((k,i)=>[k,start[k]+step[i]])));
    }
  }
  return path;
}

export function decodeView(text){
  const values=text.split(',').map(Number);
  if(values.length!==7 || !values.every(Number.isFinite) || ![0,1].includes(values[6]))return null;
  const distance=Math.hypot(...values.slice(3,6));
  if(distance<1e-8 || distance>50000.000001 || values.slice(0,3).some(n=>Math.abs(n)>1e6))return null;
  return values;
}

export function matchQuery(query){
  const predicates=query.toLowerCase().trim().split(/\s+/).map(token=>{
    const [key,...parts]=token.split(':');
    const value=parts.join(':');
    if(!value)return e=>String(e.name).toLowerCase().includes(token);
    switch(key){
      case 'type':return e=>value.split(',').includes(category(e));
      case 'faction':return e=>String(e.faction)===value;
      case 'system':return e=>coordinateKey(systemOf(e)).replaceAll(':',',')===value;
      case 'owner':return (e,owner='')=>owner.toLowerCase()===value;
      case 'status':return e=>{
        switch(value){
          case 'online':return e.type==='player'&&!!e.live;
          case 'saved':return e.type==='player'&&!e.live;
          case 'last':return !!e.lastSeen;
          case 'forecast':return !!e.predicted;
          case 'live':return !!e.live;
          default:return false;
        }
      };
      case 'id':return e=>e.id===value;
      default:return e=>String(e.name).toLowerCase().includes(token);
    }
  });
  return (e,owner)=>predicates.every(matches=>matches(e,owner));
}

export function moveChoice(index,delta,count){
  if(!count)return -1;
  if(index<0)return delta>0?0:count-1;
  return (index+delta+count)%count;
}

const fold=text=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();

// Local names and folders belong to the current profile. Never index notes.
export function localMatches(query,pins,trips,systems,limit=12){
  const needle=fold(query);
  if(!needle)return [];
  const words=needle.split(/\s+/);
  const hits=[];
  function add(kind,label,value,folder=''){
    const title=fold(label);
    const text=title+' '+fold(folder);
    if(words.every(word=>text.includes(word))){
      const rank=title===needle?0:title.startsWith(needle)?1:2;
      hits.push({kind,label,value,rank});
    }
  }
  for(const pin of pins)add('bookmark',pin.label||'',pin,pin.folder);
  for(const [label,points] of trips)add('trip',label,points);
  for(const s of systems)if(s.name&&s.name!=='default')add('system',s.name,s);
  return hits.sort((a,b)=>a.rank-b.rank).slice(0,limit);
}
