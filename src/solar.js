import {coordinateKey,systemOf,entityPosition} from './map-view.js';

// StarMade systems span 16 sectors. A giant occupies eight cells but has
// one centroid. Binary systems expose two distinct light positions.
export function stellarIndex(systems,entities,size){
  const index=new Map();
  for(const s of systems){
    if(![4,5,8,9].includes(s.type))continue;
    const center=[s.x,s.y,s.z].map(v=>v*16+7.5);
    index.set(coordinateKey(s),s.type===5?[]:s.stars?.length?
      s.stars.map(p=>[p.x,p.y,p.z]):[center]);
  }
  const observed=new Map();
  for(const e of entities){
    if(e.type!==16||e.lastSeen)continue;
    const key=coordinateKey(systemOf(e));
    const point=entityPosition(e,size);
    const stars=observed.get(key)??[];
    if(!stars.some(p=>p.every((v,i)=>v===point[i])))stars.push(point);
    observed.set(key,stars);
  }
  for(const [key,stars] of observed){
    const recorded=index.get(key);
    if(!recorded||stars.length===recorded.length)index.set(key,stars);
  }
  return index;
}

// Compute differences before converting to metres to avoid losing the
// local offsets of ships at large positive or negative sector coordinates.
export function sunlight(index,entity,position,size=1){
  const sources=index.get(coordinateKey(systemOf(entity)));
  if(!sources)return [[450/size,900/size,0]];
  return sources.map(p=>[p[0]-position.x,p[1]-position.y,p[2]-position.z])
    .filter(p=>p.some(Boolean)).sort((a,b)=>Math.hypot(...a)-Math.hypot(...b)).slice(0,2);
}
