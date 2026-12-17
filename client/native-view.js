import {prepareNativeBake} from 'starmade-3d';
import {readBlocks} from '../src/block-wire.js';
import {isanthSun,lightView,surfaceLighting} from './sunlight.js';
import * as THREE from 'three';
import { loadStarMadeShaderSources, createStarMadeCubeShaderMaterial, createViewerMaterials,buildNativeBlueprint,createStarMadeCubeAtlasLayout,collectStarMadeLodBlockInstances,segmentFromStarMadeWords } from 'starmade-3d';
import {createStarMadeLodModelRegistry,resolveStarMadeLodModelReference,loadStarMadeLodPrototypes,getStarMadeLodOrientationQuaternion} from 'starmade-3d';

const pending=new Map();
let registry,definitions;
function modelRegistry(){
  return registry??=fetch('./block-models/index.json').then(r=>r.json()).then(createStarMadeLodModelRegistry)
    .catch(error=>{registry=null;throw error;});
}
const fallback=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshLambertMaterial({color:0x888888}));

// The SDK caches prototypes. Each view owns only its instance buffers.
export async function addDetails(root,details=[]){
  if(!details.length)return;
  const models=await modelRegistry(),groups=Map.groupBy(details,d=>d[0]);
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
/** One shared native atlas, loaded only when a close entity needs it. */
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
    return {layers,normalLayers:normals,overlay};
  })().catch(error=>{ resources=null; throw error; });
  return resources;
}
// Beta measured faster on CPU. Keep hardware tracing opt-in per tab.
export function lightBackend(search){
  return new URLSearchParams(search).get('lighting')==='webgpu'?'auto':'cpu';
}
// Keep private segments and their lighting out of persistent browser storage.
async function blueprint(bytes,pack,load){
  const segments=readBlocks(bytes).map(segmentFromStarMadeWords);
  const entities=[{name:'entity',offset:[0,0,0],segments}];
  definitions??=fetch('./render-assets/blocks.json').then(r=>r.json())
    .then(list=>new Map(list.map(b=>[b.id,b]))).catch(e=>{definitions=null;throw e;});
  const blockDefinitions=await definitions;
  const lodBlocks=collectStarMadeLodBlockInstances({entities,blockDefinitions,
    registry:await modelRegistry(),modelBaseUrl:'./block-models'});
  const {prototypes}=await loadStarMadeLodPrototypes(lodBlocks,pending);
  const layout=createStarMadeCubeAtlasLayout(pack.layers.get(0).image.width/16);
  const options={entities,blockDefinitions,lodBlocks,prototypes,layout,sun:isanthSun};
  const {bake,backend}=await prepareNativeBake(options,load.signal,{
    cache:false,backend:lightBackend(location.search),renderOnly:true,worker:()=>new Worker('./blocks-worker.js?bake',{type:'module'})
  });
  const materials=createViewerMaterials(load,pack,isanthSun);
  const ship=buildNativeBlueprint(load,{...options,materials},bake);
  ship.root.userData.lightBackend=backend;
  return lightView(ship.root,materials,ship.lodShaderMaterials,pack,ship.shadowHasAnimatedAlpha,load.release);
}

let queue=Promise.resolve();
export async function createNativeEntityView(model,signal=new AbortController().signal) {
  const pack=await nativeResources(),cleanup=[];
  const load={signal,progress(){},defer(fn){cleanup.push(fn);},release(){for(const fn of cleanup.splice(0).reverse())fn();}};
  try{
    if(model.blocks){
      // A face atlas and worker are expensive. Only one bake may start at a time.
      const next=queue.then(()=>{
        signal.throwIfAborted();
        return blueprint(model.blocks,pack,load);
      });
      queue=next.catch(()=>{});
      return await next;
    }
    return await surfaceView(model,pack,load);
  }catch(error){load.release();throw error;}
}

// Pre-meshed responses never expose the private blocks behind the hull.
async function surfaceView(model,pack,load){
  const materials=[false,true].map(blended=>createStarMadeCubeShaderMaterial({
    textureLayers:pack.layers,normalTextureLayers:pack.normalLayers,overlayMap:pack.overlay,normalStrength:1,blended
  }));
  const root=new THREE.Group();
  root.name='NativeEntity';
  load.defer(()=>{
    root.traverse(disposeGeometry);
    root.removeFromParent();root.clear();
    for(const material of materials)material.dispose();
  });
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
  const light=surfaceLighting(root);
  load.defer(light.dispose);
  const view=lightView(root,materials,[],pack,true,load.release);
  return {...view,update(camera,renderer,offsets=[],...rest){
    light.update(offsets);view.update(camera,renderer,offsets,...rest);
  }};
}
