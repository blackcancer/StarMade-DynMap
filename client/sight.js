import * as THREE from 'three';

// Screen-space compass at the far clip plane. Opaque fragments win the depth
// test and transparent surfaces blend over it. Never write into scene depth.
export function createSight(scene){
  const extent=new THREE.Vector2(),heading=new THREE.Vector2();
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,depthTest:true,depthFunc:THREE.LessEqualDepth,
    uniforms:{extent:{value:extent},heading:{value:heading},tilt:{value:1}},
    vertexShader:`
      uniform vec2 extent;
      varying vec2 point;
      void main(){
        point=position.xy*60.;
        gl_Position=vec4(position.xy*extent,1.,1.);
      }`,
    fragmentShader:`
      uniform vec2 heading;
      uniform float tilt;
      varying vec2 point;
      float ink(float distanceToEdge){
        float aa=max(.01,.5*fwidth(distanceToEdge));
        return 1.-smoothstep(-aa,aa,distanceToEdge);
      }
      void main(){
        vec2 p=mat2(heading.x,-heading.y,heading.y,heading.x)*vec2(point.x,point.y/tilt);
        float r=length(p);
        float angle=degrees(atan(p.y,p.x+.00001));
        float arc=max(abs(r-38.)-1.,11.5-abs(mod(angle+45.,90.)-45.));
        float tick=max(abs(r-46.)-2.,abs(mod(angle+5.,10.)-5.)-.55);
        vec2 a=abs(p);
        float axis=max(min(a.x,a.y)-1.,abs(max(a.x,a.y)-43.)-7.);
        float arrow=max(p.y-46.,abs(p.x)*1.75+39.-p.y);
        float ring=max(max(.48*ink(abs(r-42.)-.55),.78*ink(tick)),ink(min(arc,min(axis,arrow))));
        vec2 q=abs(point);
        float dash=max(abs(q.x-51.5)-4.5,q.y-.8);
        float crosshair=max(min(q.x,q.y)-.8,abs(max(q.x,q.y)-3.5)-1.5);
        float center=ink(min(dash,min(crosshair,length(q)-1.)));
        float glow=.14*exp(-abs(r-40.)*.38);
        gl_FragColor=vec4(mix(vec3(1.,.71,.325),vec3(1.,.945,.81),center),max(max(ring,center),glow));
      }`
  });
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  mesh.frustumCulled=false;
  mesh.renderOrder=-10;
  scene.add(mesh);
  return {update(camera,width,height,size,enabled){
    mesh.visible=!!enabled;
    extent.set(size/width,size/height);
    const m=camera.matrixWorldInverse.elements;
    heading.set(m[0],m[8]).normalize();
    material.uniforms.tilt.value=Math.max(.56,Math.abs(m[6]));
    return mesh.visible ? [extent.x,extent.y,heading.x,heading.y,material.uniforms.tilt.value].map(n=>n.toFixed(5)).join(',') : 'off';
  }};
}
