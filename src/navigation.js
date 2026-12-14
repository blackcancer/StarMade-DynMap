export function validSector(point){
  return Boolean(point && [point.x,point.y,point.z].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=1000000));
}

export function parseSector(text){
  let value=text.trim();
  if(value.startsWith('(')&&value.endsWith(')'))value=value.slice(1,-1).trim();
  const parts=value.split(/\s*[,;:/]\s*|\s+/);
  if(parts.length!==3||!parts.every(part=>/^[+-]?\d+$/.test(part)))return null;
  const [x,y,z]=parts.map(Number);
  return validSector({x,y,z})?{x,y,z}:null;
}

// The integer sector on the positive side of a 16³ system's geometric centre.
export function sectorCenter({x,y,z}){
  return {x:x*16+8,y:y*16+8,z:z*16+8};
}

export function routeMetrics(points,sectorSize){
  const legs=points.map(({x,y,z},i)=>{
    if(!i)return 0;
    const last=points[i-1];
    return Math.hypot(x-last.x,y-last.y,z-last.z)*sectorSize;
  });
  return {legs,total:legs.reduce((sum,d)=>sum+d,0)};
}

// Keep boundary faces only. A hole in the player's knowledge is not a neutral claim.
export function territoryFaces(systems,filter){
  const cells=new Map();
  for(const {x,y,z,faction} of systems){
    if(!Number.isInteger(faction))continue;
    if(filter==='all'?faction!==0:String(faction)===filter)cells.set([x,y,z].join(),faction);
  }
  const faces=[];
  for(const [key,faction] of cells){
    const xyz=key.split(',').map(Number);
    for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
      const neighbor=xyz.slice();
      neighbor[axis]+=sign;
      if(cells.get(neighbor.join())===faction)continue;
      const center=xyz.map(v=>v*16+7.5);
      center[axis]+=sign*8;
      faces.push({center,axis,faction});
    }
  }
  return faces;
}

// Visual density, not a game stat. Only systems already disclosed to the viewer enter this field.
export function influence(systems,filter){
  const known=new Map();
  for(const s of systems)if(Number.isInteger(s.faction))known.set([s.x,s.y,s.z].join(),s.faction);
  const clouds=[];
  for(const [key,faction] of known){
    if(filter==='all'?faction===0:String(faction)!==filter)continue;
    const [x,y,z]=key.split(',').map(Number);
    let allied=0,rival=0;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
      const d2=i*i+j*j+k*k;
      if(!d2)continue;
      const owner=known.get([x+i,y+j,z+k].join());
      if(owner===faction)allied+=1/d2;
      else if(owner)rival+=1/d2;
    }
    const power=(1+0.85*allied/(4+allied))/(1+0.13*rival);
    clouds.push({x,y,z,faction,power});
  }
  return clouds;
}
