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
  if(view.surface){
    const material=view.surface.material;
    material.uniforms.solar={value:[new THREE.Vector3(.4,.8,.3).normalize(),new THREE.Vector3()]};
    material.vertexShader='uniform vec3 solar[2];\n'+material.vertexShader.replace(/  vec3 sunDirection[\s\S]*?  lodColor =/,`
  vec3 n=normalize(normalMatrix*normal);
  float diffuse=.2+.8*(max(dot(n,mat3(viewMatrix)*solar[0]),0.)+max(dot(n,mat3(viewMatrix)*solar[1]),0.));
  lodColor =`);
    const update=view.update;
    view.update=(camera,renderer,offsets)=>{
      update(camera);
      material.uniforms.solar.value.forEach((v,i)=>offsets[i]?v.fromArray(offsets[i]).normalize().divideScalar(offsets.length):v.setScalar(0));
    };
  }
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
      if(!visible.has(key)||visible.get(key)[0].geometry!==batch.userData.source){
        batch.removeFromParent();
        batch.dispose();batch.geometry.dispose();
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
          material.vertexShader=material.vertexShader.replace('uniform vec3 solar[2];','attribute vec3 sunA;attribute vec3 sunB;')
            .replace('solar[0]','sunA').replace('solar[1]','sunB');
          // Map markers have translation and uniform positive scale only.
          material.vertexShader=material.vertexShader.replace('modelViewMatrix * vec4(position','modelViewMatrix * instanceMatrix * vec4(position');
          const geometry=new THREE.BufferGeometry().copy(first.geometry);
          for(const name of ['sunA','sunB'])geometry.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(96),3));
          batch=new THREE.InstancedMesh(geometry,material,32);
          batch.userData.source=first.geometry;
          batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          batch.frustumCulled=false;
          this.groups.set(key,batch);
        }
        batch.count=surfaces.length;
        surfaces.forEach((s,i)=>{
          batch.setMatrixAt(i,s.matrixWorld);
          const [a,b]=s.material.uniforms.solar.value;
          batch.geometry.attributes.sunA.setXYZ(i,a.x,a.y,a.z);
          batch.geometry.attributes.sunB.setXYZ(i,b.x,b.y,b.z);
        });
        batch.geometry.attributes.sunA.needsUpdate=batch.geometry.attributes.sunB.needsUpdate=true;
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
