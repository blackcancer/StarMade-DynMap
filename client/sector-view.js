import * as THREE from 'three';
import {addDetails,disposeGeometry} from './native-view.js';
import {getStarMadeLodOrientationQuaternion} from 'starmade-3d';

const crosses=new Map();
const upright=getStarMadeLodOrientationQuaternion(2,3).invert();
function addCrosses(piece,tile,positions,step,redraw){
  if(!crosses.has(tile)){
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute([
      -.5,-.5,-.5, .5,-.5,.5, .5,.5,.5, -.5,.5,-.5,
       .5,-.5,-.5, -.5,-.5,.5, -.5,.5,.5, .5,.5,-.5
    ],3));
    const u=tile%16,v=15-Math.floor(tile%256/16);
    const quad=[u+.01,v+.01,u+.99,v+.01,u+.99,v+.99,u+.01,v+.99];
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute([...quad,...quad].map(n=>n/16),2));
    geometry.setIndex([0,1,2,0,2,3,4,5,6,4,6,7]);
    geometry.computeVertexNormals();
    const cutout=material(Math.floor(tile/256),redraw).clone();
    cutout.side=THREE.DoubleSide;
    crosses.set(tile,{geometry,cutout});
  }
  const {geometry,cutout}=crosses.get(tile);
  const mesh=new THREE.InstancedMesh(geometry,cutout,positions.length);
  const matrix=new THREE.Matrix4(),scale=new THREE.Vector3().setScalar(1/step);
  positions.forEach(([x,y,z,orientation],i)=>{
    const rotation=getStarMadeLodOrientationQuaternion(orientation,3).multiply(upright);
    mesh.setMatrixAt(i,matrix.makeRotationFromQuaternion(rotation).scale(scale).setPosition(x/step,y/step,z/step));
  });
  piece.add(mesh);
}

let definitions;
const textures=new Map();
function material(layer,redraw) {
  if(!textures.has(layer)){
    const map=new THREE.TextureLoader().load('./render-assets/'+(layer===7?'custom':'t00'+layer)+'.png',redraw);
    map.colorSpace=THREE.SRGBColorSpace;
    map.magFilter=THREE.NearestFilter;
    textures.set(layer,new THREE.MeshLambertMaterial({map,alphaTest:.4}));
  }
  return textures.get(layer);
}

// Batch exposed faces into indexed quads. Keep each block relative to its own plate.
const sides=['right','left','top','bottom','front','back'];
const axis=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const corners=axis.map(([x,y,z])=>{
  const right=[Math.abs(y)+z,0,-x], up=[0,1-Math.abs(y),-y];
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>right.map((r,j)=>r*u+up[j]*v));
});
function surface(values,layer,redraw) {
  const count=values.length/6;
  const g=new THREE.BufferGeometry(),indices=new Uint32Array(6*count);
  const position=new Float32Array(count*12),normal=new Int8Array(count*12),uv=new Uint16Array(count*8);
  for(let i=0;i<count;i++){
    const a=6*i,k=4*i,j=values[a+3],n=axis[j];
    indices[a]=k;indices[a+1]=k+1;indices[a+2]=k+2;
    indices[a+3]=k;indices[a+4]=k+2;indices[a+5]=k+3;
    for(let b=0;b<4;b++){
      for(let d=0;d<3;d++){
        position[3*(k+b)+d]=values[a+d]+(n[d]+corners[j][b][d])*.5;
        normal[3*(k+b)+d]=n[d]*127;
      }
      uv[2*(k+b)]=values[a+4]*4096+(b===1||b===2?4056:40);
      uv[2*(k+b)+1]=values[a+5]*4096+(b>=2?4056:40);
    }
  }
  g.setIndex(new THREE.BufferAttribute(indices,1));
  g.setAttribute('position',new THREE.BufferAttribute(position,3));
  g.setAttribute('normal',new THREE.BufferAttribute(normal,3,true));
  g.setAttribute('uv',new THREE.BufferAttribute(uv,2,true));
  return new THREE.Mesh(g,material(layer,redraw));
}
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
async function build(bytes,step,redraw) {
  definitions??=fetch('./render-assets/blocks.json').then(r=>r.json()).then(list=>new Map(list.map(b=>[b.id,b])));
  const blocks=await definitions, data=new DataView(bytes), root=new THREE.Group();
  let offset=4;
  const short=()=>{offset+=2;return data.getInt16(offset-2);};
  for(let i=0;i<data.getInt32(0);i++){
    const m=Array.from({length:12},()=>{offset+=4;return data.getFloat32(offset-4);});
    const piece=new THREE.Group(),layers=new Map(),seen=new Map(),sprites=new Map(),details=[];
    piece.matrixAutoUpdate=false;
    piece.matrix.set(m[0],m[1],m[2],m[9],m[3],m[4],m[5],m[10],m[6],m[7],m[8],m[11],0,0,0,1);
    piece.matrix.scale(new THREE.Vector3(step,step,step));
    root.add(piece);
    const box=new THREE.Box3();
    for(let x=short();x!==-32768;x=short()){
      const y=short(),z=short(),block=blocks.get(short()),flags=data.getUint8(offset++);
      const mask=flags&63,orientation=flags&128?data.getUint8(offset++):2;
      if(block?.blockStyle===3){
        if(step===1&&block.lodShape)details.push([block.lodShape,3,orientation,x,y,z]);
        else if(step<=2){
          const tile=block.textures.right;
          if(!sprites.has(tile))sprites.set(tile,[]);
          sprites.get(tile).push([x,y,z,orientation]);
        }
        continue;
      }
      const u=Math.floor(x/step),v=Math.floor(y/step),w=Math.floor(z/step);
      const key=((u+512)*1024+v+512)*1024+w+512;
      if(step>1){
        const prev=seen.get(key);
        if(prev){prev.mask|=mask;continue;}
        seen.set(key,{u,v,w,block,mask});
        continue;
      }
      emit(u,v,w,block,mask);
    }
    for(const {u,v,w,block,mask} of seen.values())emit(u,v,w,block,mask);
    function emit(u,v,w,block,mask){
      box.expandByPoint(new THREE.Vector3(u,v,w));
      for(let j=0;j<6;j++){
        if(!(mask & (1<<j)))continue;
        const id=block?.textures[sides[j]]??0, layer=Math.floor(id/256);
        if(!layers.has(layer))layers.set(layer,[]);
        const shift=(step-1)/(2*step);
        layers.get(layer).push(u+shift,v+shift,w+shift,j,id%16,15-Math.floor(id%256/16));
      }
    }
    for(const [layer,values] of layers){
      const mesh=surface(values,layer,redraw);
      mesh.geometry.boundingBox=box.clone().expandByScalar(1);
      mesh.geometry.boundingSphere=mesh.geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
      piece.add(mesh);
    }
    for(const [tile,positions] of sprites)addCrosses(piece,tile,positions,step,redraw);
    await addDetails(piece,details);
    await pause();
  }
  return {root,update(){},dispose(){root.removeFromParent();root.traverse(disposeGeometry);}};
}
export function sectorLoader(fetcher,redraw){
  let current;
  async function request(p){
    for(let i=0;i<60;i++){
      const r=await fetcher('/api/terrain?'+new URLSearchParams({x:p.x,y:p.y,z:p.z}));
      if(r.status===202){await new Promise(resolve=>setTimeout(resolve,1500));continue;}
      if(!r.ok)throw Error('Terrain indisponible');
      return r.arrayBuffer();
    }
    throw Error('Générateur occupé');
  }
  return async (p,level)=>{
    if(current?.id!==p.id)current={id:p.id,bytes:request(p)};
    try{return await build(await current.bytes,level===0?1:level===1?2:level*2,redraw);}
    catch(e){if(current?.id===p.id)current=null;throw e;}
  };
}
