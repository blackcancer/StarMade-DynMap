import {surfaceLighting} from './sunlight.js';
import {requestPlanet} from '../src/client-planet.js';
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

// Batch indexed faces per atlas. Keep each block relative to its own plate.
const sides=['right','left','top','bottom','front','back'];
const faceMaterials=new Map();
function faceShader(shader){
  // Low three bits select a side, followed by two four-bit atlas coordinates.
  shader.vertexShader='attribute float faceCode;\n'+shader.vertexShader
    .replace('#include <uv_vertex>',`
      vec2 corner=vec2((gl_VertexID+1)&2,gl_VertexID&2)-1.;
      vec4 faceData=vec4(position/16.,faceCode);
      vec3 faceNormal=vec3(0.);
      faceNormal[int(mod(faceData.w,8.)/2.)]=1.-2.*mod(faceData.w,2.);
      vec2 tile=vec2(mod(floor(faceData.w/8.),16.),floor(faceData.w/128.));
      vMapUv=(tile*4096.+2048.+corner*2008.)/65535.;
    `)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal=faceNormal;')
    .replace('#include <begin_vertex>',`
      vec3 right=vec3(abs(faceNormal.y)+faceNormal.z,0.,-faceNormal.x);
      vec3 up=vec3(0.,1.-abs(faceNormal.y),-faceNormal.y);
      vec3 transformed=faceData.xyz+.5*(faceNormal+corner.x*right+corner.y*up);
    `);
}

// GPU corners are absent from the position buffer. Test the exposed planes in plate space.
function pickFace(caster,hits){
  const ray=caster.ray.clone().applyMatrix4(this.matrixWorld.clone().invert());
  if(!ray.intersectsBox(this.geometry.boundingBox))return;
  const {position,faceCode}=this.geometry.attributes,point=new THREE.Vector3();
  let closest=Infinity;
  for(let i=0;i<position.count;i+=4){
    const side=faceCode.getX(i)&7,d=side>>1,sign=1-2*(side&1);
    const dir=ray.direction.getComponent(d);
    if(dir*sign>=0)continue;
    const t=(position.getComponent(i,d)/16+.5*sign-ray.origin.getComponent(d))/dir;
    if(t<0||t>=closest)continue;
    ray.at(t,point);
    const a=(d+1)%3,b=(d+2)%3;
    if(Math.abs(point.getComponent(a)-position.getComponent(i,a)/16)<=.5&&Math.abs(point.getComponent(b)-position.getComponent(i,b)/16)<=.5)closest=t;
  }
  if(closest===Infinity)return;
  ray.at(closest,point).applyMatrix4(this.matrixWorld);
  const distance=point.distanceTo(caster.ray.origin);
  if(distance>=caster.near&&distance<=caster.far)hits.push({object:this,point,distance});
}

function surface(values,layer,redraw) {
  // Large indexed draws avoid the per-instance overhead of tiny quads
  // on software WebGL. Centres are exact sixteenths for all four levels.
  const g=new THREE.BufferGeometry(),count=values.length/4;
  const vertices=new Int16Array(16*count),indices=new Uint32Array(6*count);
  for(let i=0;i<count;i++){
    const v=i*4;
    for(let k=0;k<4;k++){
      const offset=(v+k)*4;
      vertices[offset]=values[v]*16;
      vertices[offset+1]=values[v+1]*16;
      vertices[offset+2]=values[v+2]*16;
      vertices[offset+3]=values[v+3];
    }
    const a=6*i;
    indices[a]=v;indices[a+1]=v+1;indices[a+2]=v+2;
    indices[a+3]=v;indices[a+4]=v+2;indices[a+5]=v+3;
  }
  const buffer=new THREE.InterleavedBuffer(vertices,4);
  g.setAttribute('position',new THREE.InterleavedBufferAttribute(buffer,3,0));
  g.setAttribute('faceCode',new THREE.InterleavedBufferAttribute(buffer,1,3));
  g.setIndex(new THREE.BufferAttribute(indices,1));
  if(!faceMaterials.has(layer)){
    const faces=material(layer,redraw).clone();
    faces.onBeforeCompile=faceShader;
    faceMaterials.set(layer,faces);
  }
  const mesh=new THREE.Mesh(g,faceMaterials.get(layer));
  mesh.raycast=pickFace;
  return mesh;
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
        layers.get(layer).push(u+shift,v+shift,w+shift,j+8*(id%16)+128*(15-Math.floor(id%256/16)));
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
  const light=surfaceLighting(root);
  return {root,update(camera,renderer,offsets){light.update(offsets);},dispose(){light.dispose();root.removeFromParent();root.traverse(disposeGeometry);}};
}
export function sectorLoader(fetcher,redraw){
  let current;
  async function request(p){
    for(let i=0;i<60;i++){
      const url='/api/terrain?'+new URLSearchParams({x:p.x,y:p.y,z:p.z});
      const r=p.kind===2 ? await requestPlanet(fetcher,url) : await fetcher(url);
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
