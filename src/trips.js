import {validSector,routeMetrics} from './navigation.js';

export function tripHistory(limit=32){
  let current;
  const stack=[];
  return {
    reset(){stack.length=0;current=undefined;},
    record(points){
      const next=JSON.stringify(points);
      if(current!==undefined&&next!==current){
        stack.push(current);
        if(stack.length>limit)stack.shift();
      }
      current=next;
      return stack.length;
    },
    undo(){
      if(!stack.length)return null;
      current=stack.pop();
      return JSON.parse(current);
    }
  };
}

export function readTrips(raw){
  const valid=new Map();
  if(!Array.isArray(raw))return valid;
  for(const entry of raw){
    if(!Array.isArray(entry))continue;
    const [label,points]=entry;
    if(typeof label!=='string'||!label.trim()||label.length>40)continue;
    if(!Array.isArray(points)||!points.length||points.length>64||!points.every(validSector))continue;
    valid.set(label.trim(),points.map(({x,y,z})=>({x,y,z})));
  }
  return valid;
}

export function overRange(points,sectors){
  if(!(sectors>0))return [];
  return routeMetrics(points,1).legs.flatMap((leg,i)=>leg>sectors?[i]:[]);
}
