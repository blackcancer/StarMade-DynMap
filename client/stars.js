import * as THREE from 'three';

const sphere=new THREE.SphereGeometry(1,32,20);
const disk=new THREE.RingGeometry(1.15,2.4,64);
const accretion=new THREE.MeshBasicMaterial({color:0xffa660,side:THREE.DoubleSide});
const darkness=new THREE.MeshBasicMaterial({color:0x03010a});
const sun=new THREE.ShaderMaterial({
  uniforms:{brightness:{value:1}},vertexShader:`varying vec3 n;
    void main(){n=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform float brightness;varying vec3 n;
    float hash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
    float noise(vec3 p){
      vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
      mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1)),f.x),f.y),f.z);
    }
    void main(){
      vec3 p=normalize(n);
      float heat=noise(p*9.)*.5+noise(p*26.)*.35+noise(p*90.)*.15;
      gl_FragColor=vec4(brightness*mix(vec3(1.,.32,.08),vec3(1.,1.,.82),smoothstep(.15,.77,heat)),1.);
    }`
});
const canvas=document.createElement('canvas');
canvas.width=canvas.height=128;
const ctx=canvas.getContext('2d'),glow=ctx.createRadialGradient(64,64,0,64,64,64);
for(const [stop,color] of [[0,'#fffada'],[.21,'#ffd77d'],[.32,'#ff912a88'],[.56,'#ff641629'],[1,'#ff5b0000']])glow.addColorStop(stop,color);
ctx.fillStyle=glow;ctx.fillRect(0,0,128,128);
const corona=new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),blending:THREE.AdditiveBlending,depthWrite:false,transparent:true});
export function star(type){
  const body=new THREE.Mesh(sphere,type===5?darkness:sun);
  body.scale.setScalar(type===8?.85:.325);
  if(type===5){
    const ring=new THREE.Mesh(disk,accretion);
    ring.rotation.x=1.2;
    body.add(ring);
  }else{
    const halo=new THREE.Sprite(corona);
    halo.scale.setScalar(9);
    halo.raycast=()=>{};
    body.add(halo);
  }
  return body;
}
