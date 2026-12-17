import {previewGrid,previewMesh} from './voxel-preview.js';
import {segmentKey,segmentFromStarMadeWords} from 'starmade-3d';
import {createNativeEntityGeometry} from './native-geometry.js';

// The level grid divides 32 and its origin is shifted by 16. No cell spans
// two segments. Only the six face neighbours affect surface visibility.
const steps=[[32,0,0],[-32,0,0],[0,32,0],[0,-32,0],[0,0,32],[0,0,-32]];
const fields=['positions','colors','normals','emissiveColors'];
function merge(parts,typed){
  const result={...parts[0],bounds:null,indices:[],cellCount:0,sourceBlockCount:0,triangleCount:0,quadCount:0};
  const size=parts.reduce((n,part)=>n+part.positions.length,0);
  if(typed)result.indices=new Uint32Array(parts.reduce((n,part)=>n+part.indices.length,0));
  for(const key of fields)result[key]=typed ? new Float32Array(size) : [];
  let offset=0,index=0;
  for(const part of parts){
    const base=offset/3;
    for(const i of part.indices)result.indices[index++]=base+i;
    for(const key of fields){
      if(typed)result[key].set(part[key],offset);
      else for(const value of part[key])result[key].push(value);
    }
    offset+=part.positions.length;
    for(const key of ['cellCount','sourceBlockCount','triangleCount','quadCount'])result[key]+=part[key];
    if(part.bounds){
      result.bounds??=structuredClone(part.bounds);
      for(let i=0;i<3;i++){
        result.bounds.min[i]=Math.min(result.bounds.min[i],part.bounds.min[i]);
        result.bounds.max[i]=Math.max(result.bounds.max[i],part.bounds.max[i]);
      }
    }
  }
  return result;
}

export class SegmentCache {
  constructor(limit=64*1024**2,typed=false){
    this.typed=typed;
    this.terrainRecords=new Map();
    this.terrainBytes=0;
    this.terrainLimit=16*1024**2;
    this.limit=limit;
    this.entries=new Map();
    this.bytes=0;
    this.reused=0;
  }
  remember(key,build){
    const hit=this.entries.get(key);
    if(hit){
      this.reused++;
      this.entries.delete(key);
      this.entries.set(key,hit);
      return hit.mesh;
    }
    const mesh=build();
    const size=mesh.batches
      ? 512+mesh.details.length*256+mesh.batches.reduce((n,b)=>n+1024+16*(b.indices.length+Object.values(b.attributes).reduce((sum,a)=>sum+a.values.length,0)),0)
      : 512+16*(mesh.indices.length+mesh.positions.length*4);
    if(size<=this.limit){
      while(this.bytes+size>this.limit){
        const oldest=this.entries.keys().next().value;
        this.bytes-=this.entries.get(oldest).size;
        this.entries.delete(oldest);
      }
      this.entries.set(key,{mesh,size});
      this.bytes+=size;
    }
    return mesh;
  }
  build(segments,cellSize,definitions,palette){
    const index=new Map(segments.map(s=>[segmentKey(s.x,s.y,s.z),s]));
    if(index.size!==segments.length)throw Error('Duplicate LOD segment origin');
    // Expand only a native cache miss and the neighbours actually queried
    // by the SDK. Drop the expanded block objects after this level.
    const decoded=new Map();
    function expand(segment){
      if(!segment)return;
      // Bound the live working set to one segment and its six face neighbours.
      // Keep recently used neighbours even when the centre moves across a seam.
      const current=decoded.get(segment) ?? segmentFromStarMadeWords(segment);
      decoded.delete(segment);
      if(decoded.size===7)decoded.delete(decoded.keys().next().value);
      decoded.set(segment,current);
      return current;
    }
    const resolve=(x,y,z)=>expand(index.get(segmentKey(x,y,z)));
    const grids=new Map();
    function grid(segment){
      if(!segment)return;
      if(!grids.has(segment))grids.set(segment,previewGrid(segment,cellSize,palette));
      return grids.get(segment);
    }
    const parts=segments.map(segment=>{
      const {x,y,z}=segment;
      const adjacent=steps.map(([dx,dy,dz])=>index.get(segmentKey(x+dx,y+dy,z+dz)));
      const key=[cellSize,x,y,z,segment.digest,...adjacent.map(s=>s?.digest)].join('/');
      return this.remember(key,()=>cellSize
        ? previewMesh(grid(segment),adjacent.map(grid))
        : this.typed ? createNativeEntityGeometry([expand(segment)],definitions,resolve,true)
        : createNativeEntityGeometry([segment],definitions,index));
    });
    if(parts.length===1)return parts[0];
    if(cellSize)return merge(parts,this.typed);
    return {kind:'native',unit:'metre',batches:parts.flatMap(p=>p.batches),details:parts.flatMap(p=>p.details),
      triangleCount:parts.reduce((n,p)=>n+p.triangleCount,0)};
  }
}
