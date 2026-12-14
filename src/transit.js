import {coordinateKey} from './map-view.js';
import {planJumps} from './workspace.js';
import {validSector} from './navigation.js';

export function hostileZones(systems,relations,faction){
  const foes=new Set();
  for(const {a,b,code} of relations){
    if(code!==1)continue;
    if(a===faction)foes.add(b);
    if(b===faction)foes.add(a);
  }
  return systems.filter(s=>foes.has(s.faction)).map(({x,y,z})=>({x,y,z}));
}
const same=(a,b)=>coordinateKey(a)===coordinateKey(b);
export function transitAt(points,index,links){
  if(!index)return;
  return links.find(l=>same(points[index-1],l.from)&&same(points[index],l.to));
}
const axes=['x','y','z'];
const length=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

// Slab intersection with the entire hostile system, including boundary faces.
function crosses(start,end,zone){
  let low=0,high=1;
  for(const key of axes){
    const from=zone[key]*16-.5-start[key],delta=end[key]-start[key];
    if(!delta){
      if(from>0||from+16<0)return false;
      continue;
    }
    const a=from/delta,b=(from+16)/delta;
    low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));
    if(low>high)return false;
  }
  return true;
}

function leg(start,end,range,links,avoid,limit){
  const blocked=(a,b)=>avoid.find(z=>crosses(a,b,z));
  if(blocked(start,start)||blocked(end,end))return null;
  const open=new Map(),best=new Map();
  let budget=12000;
  function offer(point,path){
    const id=coordinateKey(point);
    if(path.length>limit||path.length>=(best.get(id)??Infinity))return;
    best.set(id,path.length);
    open.set(id,{point,path});
  }
  offer(start,[start]);
  while(open.size){
    const {point,path}=[...open.values()].reduce((a,b)=>a.path.length<=b.path.length?a:b);
    open.delete(coordinateKey(point));
    if(same(point,end))return path;
    const targets=new Map([[coordinateKey(end),end]]);
    for(const {from,to} of links){
      if(same(point,from)){
        if(!blocked(to,to))offer(to,[...path,to]);
      }else targets.set(coordinateKey(from),from);
    }
    const diverted=new Set();
    for(const [id,target] of targets){
      if(--budget<0)return null;
      const bound=path.length+Math.ceil(length(point,target)/range);
      if(bound>limit||bound>=(best.get(id)??Infinity))continue;
      const jumps=planJumps([point,target],range,limit-path.length+1);
      if(!jumps)continue;
      let hit;
      for(let i=1;i<jumps.length&&!hit;i++)hit=blocked(jumps[i-1],jumps[i]);
      if(!hit){offer(target,path.concat(jumps.slice(1)));continue;}
      if(diverted.has(hit))continue;
      diverted.add(hit);
      // Explore outer corners lazily only for boxes blocking candidate paths.
      for(let i=0;i<8;i++){
        const corner=Object.fromEntries(axes.map((k,j)=>[k,16*hit[k]+((i>>j)&1?16:-1)]));
        if(validSector(corner))targets.set(coordinateKey(corner),corner);
      }
    }
  }
  return null;
}

export function planTransit(points,range,{links,avoid}={links:[],avoid:[]},limit=64){
  if(!(range>=1))return null;
  if(!links.length&&!avoid.length)return planJumps(points,range,limit);
  const path=points.slice(0,1);
  for(const end of points.slice(1)){
    const steps=leg(path.at(-1),end,range,links,avoid,limit-path.length+1);
    if(!steps)return null;
    path.push(...steps.slice(1));
  }
  return path;
}
