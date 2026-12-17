import * as THREE from 'three';
import {applyStarMadeSceneSunToShaderMaterial,bindStarMadeDirectionalShadowRoot,
  createStarMadeDirectionalShadowPipeline,updateStarMadeCubeShaderTime,
  updateStarMadeCubeShaderClipPlanes,updateStarMadeCubeShaderMVP,
  updateStarMadeBlockLightSourcesViewSpace} from 'starmade-3d';

const gray=n=>new THREE.Vector3(n,n,n);
export const isanthSun={
  position:new THREE.Vector3(450,900,0),direction:new THREE.Vector3(1,2,0).normalize(),
  ambient:gray(.45),diffuse:gray(1),specular:gray(.45),sourceAmbient:gray(.05),occlusionFloor:0
};

// The SDK expects metres. Keep the map projection (and shared depth buffer)
// in sectors, but evaluate illumination and the shadow lookup in metres.
function install(material){
  const u=material.uniforms;
  u.mapMetres={value:1};
  u.mapOtherSun={value:new THREE.Vector3()};
  u.mapSunCount={value:1};
  const header='uniform float mapMetres; uniform int mapSunCount; uniform vec3 mapOtherSun;\n';
  const point='starMadeLightSources[0].position.xyz - vPos.xyz';
  const second=fragment=>`
    if(mapSunCount==2){
      vec3 otherDir=normalize(mapOtherSun-vPos.xyz);
      float otherDiff=min(1.,max(dot(norm,otherDir),0.)*diffuseStrength);
      float otherSpec=pow(max(dot(-reflect(otherDir,norm),viewDir),0.),shininess);
      vec3 other=(otherDiff*color+specPower*otherSpec*mix(vec3(1.),color,.7)*vec3(1.,.95,.85))*sunOcclusion;
      vec2 visibility=vec2(1.);
      ${fragment?`if(starMadeShadowStrength>0.){
        vec2 blocked=1.-vec2(shad(0),shad(1));
        visibility=min(vec2(1.),1.17-occlusionVec.w*starMadeShadowStrength*blocked)*1.2;
      }`:''}
      return .5*((ambient+diffuse+specular)*visibility.x+(ambient+other)*visibility.y);
    }
    if(mapSunCount==0)return ambient;
    return vec3(ambient+diffuse+specular);`;
  const light=(shader,local,fragment=false)=>shader.replace(point,'starMadeLightSources[0].position.xyz * mapMetres - vPos.xyz')
    .replace('return vec3(ambient + diffuse + specular);',
      (local?'if(localLight)return vec3(ambient + diffuse + specular);':'')+second(fragment));
  material.vertexShader=header+light(material.vertexShader,false)
    .replace(/(vPos\s*=\s*modelViewMatrix\s*\*\s*vec4\([^;]+;)/,'$1\n vPos.xyz *= mapMetres;')
    .replace(/gl_Position\s*=\s*projectionMatrix\s*\*\s*vPos;/,'gl_Position=projectionMatrix*vec4(vPos.xyz/mapMetres,1.);')
    .replace(/vec4 starMadeShadowWorldPosition = [^;]+;/,'vec4 starMadeShadowWorldPosition = vPos;');
  material.fragmentShader=header+light(material.fragmentShader,material.fragmentShader.includes('bool localLight'),true)
    .replace('if(dist >= 68.0)', 'if(mapSunCount!=2 && dist >= 68.0)')
    .replace('if(starMadeShadowStrength <= 0.0){ return vec3(1.0); }',
      'if(mapSunCount==2 || starMadeShadowStrength <= 0.0){ return vec3(1.0); }');
}

// The depth pipeline uses a block-sized frustum. Its detached caster group
// shares the original mesh buffers without inheriting the map's tiny scale.
export function lightView(root,materials,details,pack,animated,release){
  const receivers=[...materials,...details];
  for(const material of receivers)install(material);
  const localBox=new THREE.Box3().setFromObject(root);
  const center=localBox.getCenter(new THREE.Vector3());
  let maps=[],key='',last=performance.now();
  function clear(){
    for(const map of maps)map.renderTarget.dispose();
    maps=[];
  }
  return {root,suspend(){clear();key='';},dispose(){clear();release();},update(camera,renderer,offsets=[],sectorSize=1,quality=2048){
    const now=performance.now(),dt=Math.min(.55,(now-last)/1000);
    last=now;
    root.updateWorldMatrix(true,true);
    const scale=root.matrixWorld.getMaxScaleOnAxis(),metres=1/scale;
    const origin=new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
    const suns=offsets.map(p=>new THREE.Vector3(...p).multiplyScalar(sectorSize));
    const directions=suns.map(p=>p.clone().sub(center).normalize());
    const canCast=renderer?.extensions.has('EXT_color_buffer_float');
    const revision=canCast?quality+':'+directions.map(d=>d.toArray().map(x=>x.toFixed(5)).join()).join('|'):'';
    if(key!==revision){
      clear();
      key=revision;
      if(canCast)maps=directions.map(lightDirection=>{
        const map=createStarMadeDirectionalShadowPipeline({instanceLodShadows:true,viewCamera:camera,
          lightDirection,mapSize:quality,singleChannelDepth:true,strength:1,
          sceneBounds:localBox,frustumPadding:.125,cubeTextureLayers:pack.layers});
        bindStarMadeDirectionalShadowRoot(map,root);
        return map;
      });
    }
    const position=(suns[0]??isanthSun.position).clone().multiplyScalar(scale).add(origin);
    const other=(suns[1]??position).clone();
    if(suns[1])other.multiplyScalar(scale).add(origin).applyMatrix4(camera.matrixWorldInverse).multiplyScalar(metres);
    const eyeToModel=camera.matrixWorld.clone();
    eyeToModel.setPosition(camera.position.clone().sub(origin).multiplyScalar(metres));
    const matrices=maps.map(m=>m.shadowParams.matrices[0].clone().multiply(eyeToModel));
    for(const material of receivers){
      const u=material.uniforms;
      applyStarMadeSceneSunToShaderMaterial(material,{...isanthSun,position});
      u.mapMetres.value=metres;
      u.mapSunCount.value=suns.length;
      u.mapOtherSun.value.copy(other);
      u.viewPos.value.setFromMatrixPosition(eyeToModel);
      if(maps.length<2)u.starMadeShadowMap1.value=u.starMadeShadowMap2.value;
      if(!maps.length)u.starMadeShadowMap0.value=u.starMadeShadowMap2.value;
      if(maps.length){
        maps[0].applyToCubeMaterial(material);
        maps.forEach((m,i)=>{
          u['starMadeShadowMatrix'+i].value=matrices[i];
          u['starMadeShadowMap'+i].value=m.renderTarget.texture;
        });
      }else u.starMadeShadowStrength.value=0;
    }
    for(const material of materials){
      updateStarMadeCubeShaderTime(material,dt);
      updateStarMadeCubeShaderClipPlanes(material,camera.near,camera.far);
      updateStarMadeCubeShaderMVP(material,camera.matrixWorldInverse,camera.projectionMatrix);
      updateStarMadeBlockLightSourcesViewSpace(material,camera.matrixWorldInverse);
    }
    if(!maps.length)return;
    const parent=root.parent,previous=root.scale.clone();
    try{
      root.parent=null;
      root.scale.setScalar(1);
      for(const map of maps)map.render(renderer,animated?materials[1].uniforms.animationTime.value:0);
    }finally{
      root.parent=parent;
      root.scale.copy(previous);
      root.updateWorldMatrix(true,true);
    }
  }};
}

// Lightweight surfaces (planet quads and legacy detail meshes) have no
// native light atlas. Keep their two directional terms local to this view.
export function surfaceLighting(root){
  const lights=[new THREE.Vector3(),new THREE.Vector3()];
  const owned=new Map();
  function local(source){
    if(owned.has(source))return owned.get(source);
    if(!source.isMeshLambertMaterial&&!source.isMeshPhongMaterial&&!source.isMeshStandardMaterial)return source;
    const material=source.clone();
    owned.set(source,material);
    material.customProgramCacheKey=()=>source.customProgramCacheKey()+'-solar';
    material.onBeforeCompile=(shader,renderer)=>{
      source.onBeforeCompile(shader,renderer);
      shader.uniforms.mapSuns={value:lights};
      shader.fragmentShader='uniform vec3 mapSuns[2];\n'+shader.fragmentShader.replace('#include <lights_fragment_end>',`
        #include <lights_fragment_end>
        reflectedLight.directDiffuse=diffuseColor.rgb*(
          max(0.,dot(normal,mat3(viewMatrix)*mapSuns[0]))+
          max(0.,dot(normal,mat3(viewMatrix)*mapSuns[1])));
      `);
    };
    return material;
  }
  root.traverse(o=>{
    if(o.isMesh)o.material=Array.isArray(o.material)?o.material.map(local):local(o.material);
  });
  return {update(offsets=[]){
    lights.forEach((v,i)=>offsets[i]?v.fromArray(offsets[i]).normalize().divideScalar(offsets.length):v.setScalar(0));
  },dispose(){for(const material of owned.values())material.dispose();}};
}
