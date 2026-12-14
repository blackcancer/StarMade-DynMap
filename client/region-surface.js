import * as THREE from 'three';
import {edgeTable,triTable} from 'three/addons/objects/MarchingCubes.js';

// Work in system coordinates. Each tile owns its cells but evaluates the
// same world-space kernel at shared samples, including across tile edges.
const resolution=6, tile=6, cells=tile*resolution, stride=cells+1;
const plane=stride*stride, iso=0.25;
const offsets=[0,1,1+stride,stride,plane,plane+1,plane+1+stride,plane+stride];
const ends=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
const corners=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];

function sample(field,origin,sources){
  field.fill(0);
  for(const {x,y,z,radius} of sources){
    const c=[x,y,z].map((v,i)=>v*resolution-origin[i]);
    const r=radius*resolution;
    const min=c.map(v=>Math.max(0,Math.ceil(v-r)));
    const max=c.map(v=>Math.min(cells,Math.floor(v+r)));
    for(let k=min[2];k<=max[2];k++)for(let j=min[1];j<=max[1];j++){
      const d=(j-c[1])**2+(k-c[2])**2;
      for(let i=min[0];i<=max[0];i++){
        const f=1-(d+(i-c[0])**2)/(r*r);
        if(f>0)field[k*plane+j*stride+i]+=f*f*f;
      }
    }
  }
}

function polygonize(field,origin,id,positions,owners,sources){
  const vertices=new Float64Array(36);
  const scale=16/resolution;
  const low=[cells,cells,cells],high=[0,0,0];
  for(const {x,y,z,radius} of sources){
    const c=[x,y,z];
    for(let i=0;i<3;i++){
      low[i]=Math.max(0,Math.min(low[i],Math.floor((c[i]-radius)*resolution)-origin[i]));
      high[i]=Math.min(cells,Math.max(high[i],Math.ceil((c[i]+radius)*resolution)-origin[i]));
    }
  }
  for(let z=low[2];z<high[2];z++)for(let y=low[1];y<high[1];y++)for(let x=low[0];x<high[0];x++){
    const base=x+y*stride+z*plane;
    let mask=0;
    for(let i=0;i<8;i++)if(field[base+offsets[i]]<iso)mask|=1<<i;
    const edges=edgeTable[mask];
    if(!edges)continue;
    for(let e=0;e<12;e++){
      if(!(edges&(1<<e)))continue;
      const [a,b]=ends[e],lo=field[base+offsets[a]],hi=field[base+offsets[b]];
      const t=(iso-lo)/(hi-lo);
      for(let axis=0;axis<3;axis++){
        const shift=axis===0?x:axis===1?y:z;
        vertices[3*e+axis]=7.5+scale*(origin[axis]+shift+corners[a][axis]+t*(corners[b][axis]-corners[a][axis]));
      }
    }
    for(let i=mask*16;triTable[i]!==-1;i++){
      const v=3*triTable[i];
      positions.push(vertices[v],vertices[v+1],vertices[v+2]);
      owners.push(id&255,id>>8);
    }
  }
}

export function regionSurface(clouds,ids){
  const tiles=new Map();
  for(const {x,y,z,faction,power} of clouds){
    const radius=1.04+.26*power;
    const source={x,y,z,radius};
    const low=[x,y,z].map(v=>Math.floor((v-radius)/tile));
    const high=[x,y,z].map(v=>Math.floor((v+radius)/tile));
    for(let k=low[2];k<=high[2];k++)for(let j=low[1];j<=high[1];j++)for(let i=low[0];i<=high[0];i++){
      const key=[faction,i,j,k].join();
      if(!tiles.has(key))tiles.set(key,{id:ids.get(faction),origin:[i*cells,j*cells,k*cells],sources:[]});
      tiles.get(key).sources.push(source);
    }
  }
  const field=new Float32Array(stride*plane);
  const positions=[],owners=[];
  for(const {origin,id,sources} of tiles.values()){
    sample(field,origin,sources);
    polygonize(field,origin,id,positions,owners,sources);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('owner',new THREE.Uint8BufferAttribute(owners,2,true));
  return new THREE.Mesh(geometry,new THREE.ShaderMaterial({
    side:THREE.DoubleSide,blending:THREE.NoBlending,
    vertexShader:`
      attribute vec2 owner;
      varying vec2 id;
      varying vec3 viewPoint;
      void main(){
        id=owner;
        viewPoint=(modelViewMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*vec4(viewPoint,1.);
      }`,
    fragmentShader:`
      varying vec2 id;
      varying vec3 viewPoint;
      void main(){
        float depth=length(viewPoint);
        gl_FragDepth=depth/(depth+256.);
        gl_FragColor=vec4(id,0.,1.);
      }`
  }));
}
