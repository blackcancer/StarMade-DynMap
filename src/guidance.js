import {category,coordinateKey,entityPosition} from './map-view.js';
import {planTransit} from './transit.js';
import {routeMetrics} from './navigation.js';

export function nearby(entries,origin,size,kind,limit=10){
  const found=[];
  for(const item of entries){
    if(item.predicted||item.lastSeen)continue;
    if((item.type===12?'shop':category(item))!==kind)continue;
    const offsets=entityPosition(item,size).map((v,i)=>v-origin[i]);
    found.push({item,meters:Math.hypot(...offsets)*size});
  }
  return found.sort((a,b)=>a.meters-b.meters).slice(0,limit);
}

// Recompute only the approach to the next requested stop. Passing another
// destination first must not silently skip a stop on an out-and-back route.
export function guide(points,index,position,range,options){
  if(!position)return {index,waiting:true};
  while(index<points.length&&coordinateKey(points[index])===coordinateKey(position))index++;
  if(index===points.length)return {index,arrived:true};
  const target=points[index];
  const path=planTransit([position,target],range,options);
  const next=path?.[1]??target;
  const distance=routeMetrics([position,next],1).total;
  const remaining=routeMetrics([position,...points.slice(index)],1).total;
  return {index,next,distance,remaining,jumps:path?path.length-1:null};
}
