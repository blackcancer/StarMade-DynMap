import * as THREE from 'three';
import {createStarMadeBlueprintLodScene} from 'starmade-3d';

// The SDK builds a single-level LOD for each map marker. Share its geometry
// while retaining a separate object hierarchy for selection and raycasting.
export function previewView(id,level,mesh){
  const view=createStarMadeBlueprintLodScene({
    entities:[{id,transform:new THREE.Matrix4().toArray()}],
    regions:[{entityId:id,cellSize:level,mesh:{...mesh,indices:Array.from(mesh.indices)}}]
  });
  view.root.traverse(object=>{if(object.isMesh)view.surface=object;});
  return view;
}

export class Fleet {
  groups=new Map();
  draw(scene,camera,entities,renderer){
    const visible=new Map();
    const frustum=new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const hidden=[];
    for(const marker of entities){
      const {modelView}=marker.userData;
      if(!marker.visible || !modelView?.surface || !modelView.root.visible)continue;
      const surface=modelView.surface;
      surface.updateWorldMatrix(true,false);
      surface.visible=false;
      hidden.push(surface);
      if(!frustum.intersectsObject(surface))continue;
      const key=modelView.signature;
      if(!visible.has(key))visible.set(key,[]);
      visible.get(key).push(surface);
    }
    for(const [key,batch] of this.groups){
      if(!visible.has(key)||visible.get(key)[0].geometry!==batch.geometry){
        batch.removeFromParent();
        batch.dispose();
        batch.material.dispose();
        this.groups.delete(key);
      }
    }
    try{
      for(const [key,surfaces] of visible){
        const first=surfaces[0];
        if(surfaces.length===1){first.visible=true;continue;}
        let batch=this.groups.get(key);
        if(!batch){
          const material=first.material.clone();
          // Map markers have translation and uniform positive scale only.
          material.vertexShader=material.vertexShader.replace('modelViewMatrix * vec4(position','modelViewMatrix * instanceMatrix * vec4(position');
          batch=new THREE.InstancedMesh(first.geometry,material,32);
          batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          batch.frustumCulled=false;
          this.groups.set(key,batch);
        }
        batch.count=surfaces.length;
        surfaces.forEach((s,i)=>batch.setMatrixAt(i,s.matrixWorld));
        batch.instanceMatrix.needsUpdate=true;
        scene.add(batch);
      }
      renderer.render(scene,camera);
    }finally{
      for(const batch of this.groups.values())batch.removeFromParent();
      for(const surface of hidden)surface.visible=true;
    }
  }
}
