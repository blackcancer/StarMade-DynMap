import {coordinateKey,withinMapWindow} from './map-view.js';

// StellarSystem.DATA_SIZE = 2. Station and planet ordinals have separate domains.
export function forecasts(rows,view,sectors,entities) {
  const known=new Set([...sectors,...entities].map(coordinateKey));
  const result=[];
  for(const [sx,sy,sz,hex] of rows){
    if(!/^[a-f0-9]{16384}$/i.test(hex)) continue;
    const bytes=Buffer.from(hex,'hex');
    for(let i=0;i<4096;i++){
      const kind=bytes[2*i], subtype=bytes[2*i+1];
      if(kind===6 || kind>9 || (kind===2 && subtype>4) || (kind===0 && subtype>3))continue;
      const item={x:sx*16+(i&15),y:sy*16+((i>>4)&15),z:sz*16+(i>>8),kind,subtype};
      if(withinMapWindow(item,view,view.radius) && !known.has(coordinateKey(item)))result.push(item);
    }
  }
  return result;
}

// One active JVM and one most recent sector. Never retain failed promises.
export function terrainCache(generate){
  let active,last;
  return async item=>{
    const key=JSON.stringify(item);
    if(last?.key===key)return last.bytes;
    if(active)return active.key===key ? active.job : null;
    const job=generate(item);
    active={key,job};
    try {
      const bytes=await job;
      last={key,bytes};
      return bytes;
    }finally{active=null;}
  };
}

// VoidSystem stores a giant in eight sectors and a binary in two separate ones.
export function stellarPositions(x,y,z,type,hex){
  if(![4,5,8,9].includes(type) || !/^[a-f0-9]{16384}$/i.test(hex))return [];
  const bytes=Buffer.from(hex,'hex'),points=[];
  for(let i=0;i<4096;i++)if(bytes[2*i]===type){
    points.push({x:x*16+(i&15),y:y*16+(i>>4&15),z:z*16+(i>>8)});
  }
  if(type!==8 || !points.length)return points;
  const mean=key=>points.reduce((sum,p)=>sum+p[key],0)/points.length;
  return [{x:mean('x'),y:mean('y'),z:mean('z')}];
}

// terrainCache returns the same immutable buffer until the sector changes.
// Key by object identity so replacing a sector also invalidates its gzip bytes.
export function terrainCompression(compress){
  const packed=new WeakMap();
  return bytes=>{
    if(!packed.has(bytes)){
      packed.set(bytes,compress(bytes,{level:1}).catch(error=>{
        packed.delete(bytes);
        throw error;
      }));
    }
    return packed.get(bytes);
  };
}
