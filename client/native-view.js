import * as THREE from 'three';
import { loadStarMadeShaderSources, createStarMadeCubeShaderMaterial, updateStarMadeCubeShaderMVP, updateStarMadeCubeShaderClipPlanes, updateStarMadeCubeShaderTime } from 'starmade-3d';
import {createStarMadeLodModelRegistry,resolveStarMadeLodModelReference,loadStarMadeLodPrototypes,getStarMadeLodOrientationQuaternion} from 'starmade-3d';

const pending=new Map();
let registry;
const fallback=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshLambertMaterial({color:0x888888}));

// The SDK caches prototypes. Each view owns only its instance buffers.
export async function addDetails(root,details=[]){
  if(!details.length)return;
  registry??=fetch('./block-models/index.json').then(r=>r.json()).then(createStarMadeLodModelRegistry)
    .catch(error=>{registry=null;throw error;});
  const models=await registry,groups=Map.groupBy(details,d=>d[0]);
  const entries=Array.from(groups.keys(),name=>({
    modelReference:resolveStarMadeLodModelReference(name,models,'./block-models')??{name}
  }));
  const {prototypes}=await loadStarMadeLodPrototypes(entries,pending);
  for(const [name,blocks] of groups){
    const proto=prototypes.get(name)??fallback;
    proto.updateMatrixWorld(true);
    proto.traverse(child=>{
      if(!child.isMesh)return;
      for(const mat of [child.material].flat()){
        mat.transparent=false;
        mat.depthWrite=true;
        mat.alphaTest=.4;
        if(mat.map)mat.map.colorSpace=THREE.SRGBColorSpace;
      }
      const mesh=new THREE.InstancedMesh(child.geometry,child.material,blocks.length);
      mesh.name=name;
      const matrix=new THREE.Matrix4();
      blocks.forEach(([,style,orientation,x,y,z],i)=>{
        matrix.makeRotationFromQuaternion(getStarMadeLodOrientationQuaternion(orientation,style));
        mesh.setMatrixAt(i,matrix.setPosition(x,y,z).multiply(child.matrixWorld));
      });
      root.add(mesh);
    });
  }
}
export function disposeGeometry(object){
  if(object.isInstancedMesh)object.dispose();
  else object.geometry?.dispose();
}
let resources;
/** One shared native atlas/material set, loaded only when a close entity needs it. */
export function nativeResources() {
  resources ??= (async () => {
    await loadStarMadeShaderSources('./render-assets/shaders.json');
    const loader = new THREE.TextureLoader(), layers = new Map(), normals = new Map();
    await Promise.all([[0,'t000'],[1,'t001'],[2,'t002'],[3,'t003'],[7,'custom']].flatMap(([id,name]) => ['', '_NRM'].map(async suffix => {
      const texture = await loader.loadAsync(`./render-assets/${name}${suffix}.png`);
      texture.flipY=false; texture.colorSpace=THREE.NoColorSpace;
      (suffix ? normals : layers).set(id,texture);
    })));
    const overlay = await loader.loadAsync('./render-assets/overlays.png'); overlay.flipY=false;
    const options={textureLayers:layers,normalTextureLayers:normals,overlayMap:overlay,normalStrength:1};
    return [createStarMadeCubeShaderMaterial(options),createStarMadeCubeShaderMaterial({...options,blended:true})];
  })().catch(error=>{ resources=null; throw error; });
  return resources;
}
export async function createNativeEntityView(model) {
  const materials = await nativeResources(), root=new THREE.Group();
  root.name='NativeEntity';
  for(const batch of model.batches) {
    const geometry=new THREE.BufferGeometry();
    // The SDK exposes one packed buffer under two shader attribute names.
    for(const [name,attribute] of Object.entries(batch.attributes)) {
      const Type=attribute.integer ? Int32Array : Float32Array;
      const buffer=new THREE.BufferAttribute(attribute.values instanceof Type ? attribute.values : new Type(attribute.values),attribute.itemSize);
      if(attribute.integer) buffer.gpuType=THREE.IntType;
      geometry.setAttribute(name,buffer);
    }
    geometry.setAttribute("starMadeVertex",geometry.getAttribute("ivert"));
    geometry.setIndex(ArrayBuffer.isView(batch.indices)?new THREE.BufferAttribute(batch.indices,1):batch.indices);geometry.computeBoundingSphere();geometry.computeBoundingBox();
    root.add(new THREE.Mesh(geometry,materials[batch.pass==='opaque'?0:1]));
  }
  await addDetails(root,model.details);
  return {root,update(camera) {
    for(const material of materials) {
      updateStarMadeCubeShaderMVP(material,camera.matrixWorldInverse,camera.projectionMatrix);
      updateStarMadeCubeShaderClipPlanes(material,camera.near,camera.far);
      updateStarMadeCubeShaderTime(material,0.016);
    }
  },dispose() {root.traverse(disposeGeometry);root.removeFromParent();root.clear();}};
}
