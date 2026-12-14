import * as THREE from 'three';
import { loadStarMadeShaderSources, createStarMadeCubeShaderMaterial, updateStarMadeCubeShaderMVP, updateStarMadeCubeShaderClipPlanes, updateStarMadeCubeShaderTime } from 'starmade-3d';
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
    for(const [name,attribute] of Object.entries(batch.attributes)) {
      const buffer=new THREE.BufferAttribute(attribute.integer ? new Int32Array(attribute.values) : new Float32Array(attribute.values),attribute.itemSize);
      if(attribute.integer) buffer.gpuType=THREE.IntType;
      geometry.setAttribute(name,buffer);
    }
    geometry.setIndex(batch.indices);geometry.computeBoundingSphere();geometry.computeBoundingBox();
    root.add(new THREE.Mesh(geometry,materials[batch.pass==='opaque'?0:1]));
  }
  return {root,update(camera) {
    for(const material of materials) {
      updateStarMadeCubeShaderMVP(material,camera.matrixWorldInverse,camera.projectionMatrix);
      updateStarMadeCubeShaderClipPlanes(material,camera.near,camera.far);
      updateStarMadeCubeShaderTime(material,0.016);
    }
  },dispose() {root.traverse(object=>object.geometry?.dispose());root.removeFromParent();root.clear();}};
}
