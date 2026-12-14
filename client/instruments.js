import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createStarMadeBlueprintLodScene} from 'starmade-3d';

// OrbitControls drives the same target and range in both projections.
export function projection(scene,distance){
  const camera=scene.camera;
  if(!scene.orthographic)return camera;
  const ortho=scene.ortho??=new THREE.OrthographicCamera();
  ortho.position.copy(camera.position);
  ortho.quaternion.copy(camera.quaternion);
  ortho.top=distance*Math.tan(camera.fov*Math.PI/360);
  ortho.bottom=-ortho.top;
  ortho.right=ortho.top*camera.aspect;
  ortho.left=-ortho.right;
  ortho.near=camera.near;
  ortho.far=camera.far;
  ortho.updateProjectionMatrix();
  ortho.updateMatrixWorld();
  return ortho;
}

export function sphere(scene){
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(1,32,16),
    new THREE.MeshBasicMaterial({wireframe:true,color:0x62deff,transparent:true,opacity:.14,depthWrite:false}));
  mesh.visible=false;
  scene.add(mesh);
  return mesh;
}

export function projectLabel(node,position,camera,width,height){
  const p=position.clone().project(camera);
  node.hidden=Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))>1;
  if(!node.hidden)node.style.transform='translate('+((1+p.x)*width/2)+'px,'+((1-p.y)*height/2)+'px) translate(-50%,-50%)';
}

// A separate model instance and orbit target keep inspection out of the main camera history.
export async function inspectModel(scene,entity,stage,signal){
  let view;
  if(entity.terrain)view=await scene.loadSector(entity,2);
  else{
    const ref=scene.modelReference(entity);
    const model=await scene.modelQueue.load({name:ref.key+':'+ref.revision+':2',url:'/api/entity/'+entity.id+'/model?level=2'});
    if(signal.aborted)return;
    view=createStarMadeBlueprintLodScene({entities:[{id:entity.id,transform:new THREE.Matrix4().toArray()}],regions:[{entityId:entity.id,cellSize:2,mesh:model.mesh}]});
  }
  if(signal.aborted){view.dispose();return;}
  const box=new THREE.Box3().setFromObject(view.root);
  if(box.isEmpty()){view.dispose();throw Error('Empty model');}
  const camera=new THREE.PerspectiveCamera(42,1,.01,1e6);
  const world=new THREE.Scene();
  const light=new THREE.DirectionalLight(0xfff4e3,3);
  light.position.set(1,2,3);
  world.add(view.root,light,new THREE.AmbientLight(0xe4efff,2));
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
  stage.replaceChildren(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  box.getCenter(controls.target);
  const radius=box.getSize(new THREE.Vector3()).length()/2;
  camera.position.set(1,.7,1).setLength(radius*3).add(controls.target);
  controls.update();
  const draw=()=>{view.update(camera);renderer.render(world,camera);};
  const observer=new ResizeObserver(()=>{
    camera.aspect=Math.max(1,stage.clientWidth)/200;
    camera.updateProjectionMatrix();
    renderer.setSize(stage.clientWidth,200);
    draw();
  });
  observer.observe(stage);
  controls.addEventListener('change',draw);
  signal.addEventListener('abort',()=>{
    observer.disconnect();controls.dispose();view.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();
  },{once:true});
}
