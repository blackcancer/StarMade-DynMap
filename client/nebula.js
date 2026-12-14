import * as THREE from 'three';
import {regionSurface} from './region-surface.js';

const target=()=>new THREE.WebGLRenderTarget(1,1,{
  minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,depthBuffer:true
});

export class TerritoryOverlay{
  constructor(clouds,color,container,owners){
    this.container=container;
    this.ids=new Map();
    this.labels=new Map();
    this.anchors=new Map();
    this.centers=new Map();
    const text=document.createElement('canvas').getContext('2d');
    text.font='600 100px system-ui';
    this.widths=new Map();
    const palette=new Uint8Array(256*256*4);
    for(const {faction} of clouds){
      if(this.ids.has(faction))continue;
      const id=this.ids.size+1;
      this.ids.set(faction,id);
      const tint=new THREE.Color(color(faction));
      palette.set([...tint.toArray().map(n=>Math.round(n*255)),255],id*4);
      const label=document.createElement('span');
      label.className='owner-label';
      label.textContent=owners.get(faction).name;
      label.style.setProperty('--owner',color(faction));
      label.hidden=true;
      container.append(label);
      this.labels.set(id,label);
      const title=label.textContent.toUpperCase();
      this.widths.set(id,text.measureText(title).width/100+.14*title.length);
    }
    for(const {x,y,z,faction} of clouds){
      const id=this.ids.get(faction);
      if(!this.centers.has(id))this.centers.set(id,[]);
      this.centers.get(id).push(new THREE.Vector3(x,y,z).multiplyScalar(16).addScalar(7.5));
    }
    this.palette=new THREE.DataTexture(palette,256,256);
    this.palette.needsUpdate=true;
    this.volume=regionSurface(clouds,this.ids);
    this.target=target();
    this.preview=target();
    this.plane=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
      depthTest:false,depthWrite:false,transparent:true,blending:THREE.AdditiveBlending,
      uniforms:{density:{value:this.target.texture},palette:{value:this.palette},tintScale:{value:1},outline:{value:1},fade:{value:1},pixel:{value:new THREE.Vector2()}},
      vertexShader:`
        varying vec2 coord;
        void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader:`
        varying vec2 coord;
        uniform sampler2D density,palette;
        uniform vec2 pixel;
        uniform float fade,tintScale,outline;
        // Compare owner IDs before resolving subpixels. Filtering the IDs
        // themselves would invent owners along borders.
        vec4 coverage(vec2 uv,vec2 owner){
          if(owner.x+owner.y==0.)return vec4(0.);
          float edge=0.;
          for(int i=0;i<8;i++){
            float a=float(i)*.78539816;
            vec2 other=texture2D(density,uv+vec2(cos(a),sin(a))*pixel).rg;
            if(any(notEqual(owner,other)))edge=1.;
          }
          vec3 tint=texture2D(palette,(owner*255.+.5)/256.).rgb;
          float strength=min(1.,fade*.115*tintScale+.82*edge*outline);
          return vec4(tint*strength,strength);
        }
        void main(){
          vec2 stepSize=.25*pixel;
          vec2 a=coord-stepSize,b=coord+stepSize;
          vec2 id0=texture2D(density,a).rg,id1=texture2D(density,b).rg;
          vec2 id2=texture2D(density,vec2(a.x,b.y)).rg,id3=texture2D(density,vec2(b.x,a.y)).rg;
          if(dot(id0+id1+id2+id3,vec2(1.))==0.)discard;
          vec4 total=coverage(a,id0)+coverage(b,id1)
            +coverage(vec2(a.x,b.y),id2)+coverage(vec2(b.x,a.y),id3);
          gl_FragColor=vec4(total.rgb/max(total.a,.0001),total.a*.25);
          #include <colorspace_fragment>
        }`
    }));
    this.plane.frustumCulled=false;
    this.plane.renderOrder=-2;
  }
  draw(renderer,camera,width,height,distance,icons){
    this.plane.material.uniforms.fade.value=THREE.MathUtils.smoothstep(distance,2,22);
    const stamp=[width,height,distance<8,...camera.matrixWorld.elements,...camera.projectionMatrix.elements].join();
    const positions=icons.map(p=>Math.round(p.x)+','+Math.round(p.y)).join(';');
    if(stamp===this.stamp&&positions===this.positions)return;
    const moved=stamp!==this.stamp;
    this.positions=positions;
    this.stamp=stamp;
    // Limit GPU allocation on large and high-DPI displays.
    const scale=Math.min(2,Math.sqrt(6000000/Math.max(1,width*height)),
      renderer.capabilities.maxTextureSize/Math.max(1,width,height));
    this.target.setSize(Math.max(1,Math.floor(width*scale)),Math.max(1,Math.floor(height*scale)));
    this.plane.material.uniforms.pixel.value.set(1/Math.max(1,width),1/Math.max(1,height));
    const previous=renderer.getRenderTarget(),color=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
    try{
      renderer.setClearColor(0,0);
      if(moved){
        renderer.setRenderTarget(this.target);
        renderer.render(this.volume,camera);
      }
      this.placeNames(renderer,camera,width,height,distance,icons);
    }finally{
      renderer.setRenderTarget(previous);
      renderer.setClearColor(color,alpha);
    }
  }
  placeNames(renderer,camera,width,height,distance,icons){
    if(distance<8||width<80||height<50){
      for(const label of this.labels.values())label.hidden=true;
      return;
    }
    // Sample the same depth-tested field at low resolution. Keep each word
    // inside one uninterrupted horizontal run, even for concave territories.
    const w=Math.min(192,Math.ceil(width/6)),h=Math.min(128,Math.ceil(height/6));
    this.preview.setSize(w,h);
    renderer.setRenderTarget(this.preview);
    renderer.render(this.volume,camera);
    if(this.bytes?.length!==4*w*h)this.bytes=new Uint8Array(4*w*h);
    renderer.readRenderTargetPixels(this.preview,0,0,w,h,this.bytes);
    const idAt=i=>this.bytes[i*4]+256*this.bytes[i*4+1];
    // Project the anchor at full precision. The coarse mask only decides
    // whether we must relocate it, never the displacement between frames.
    const retained=new Set();
    for(const [id,{point,font,span}] of this.anchors){
      const p=point.clone().project(camera);
      const x=(1+p.x)*width/2,y=(1-p.y)*height/2;
      if(Math.abs(p.z)>1 || x<span || x+span>width || y<font/2 || y+font/2>height)continue;
      if(icons.some(icon=>Math.abs(icon.x-x)<span+15 && Math.abs(icon.y-y)<17))continue;
      const left=Math.floor((x-span)*w/width),right=Math.floor((x+span)*w/width);
      const bottom=Math.floor((height-y-font/2)*h/height),top=Math.floor((height-y+font/2)*h/height);
      let fits=true;
      for(let j=bottom;j<=top&&fits;j++)for(let i=left;i<=right;i++){
        if(idAt(j*w+i)!==id){fits=false;break;}
      }
      if(fits){
        retained.add(id);
        this.positionName(id,x,y,font);
      }
    }
    if(retained.size===this.labels.size)return;
    // A dense icon cluster can occupy a whole small territory. Remember
    // its actual silhouette for a compact label when there is no free run.
    const unmasked=this.bytes.slice();
    for(const icon of icons){
      const x=Math.floor(icon.x*w/width),y=Math.floor((height-icon.y)*h/height);
      const dx=Math.ceil(20*w/width),dy=Math.ceil(21*h/height);
      for(let j=Math.max(0,y-dy);j<=Math.min(h-1,y+dy);j++){
        this.bytes.fill(0,4*(j*w+Math.max(0,x-dx)),4*(j*w+Math.min(w,x+dx+1)));
      }
    }
    const best=new Map();
    const pad=Math.max(1,Math.ceil(9*h/height));
    for(let y=pad;y<h-pad;y++){
      let start=0,previous=0;
      for(let x=0;x<=w;x++){
        let id=x===w?0:idAt(y*w+x);
        if(id && (idAt((y-pad)*w+x)!==id || idAt((y+pad)*w+x)!==id))id=0;
        if(id===previous)continue;
        if(previous){
          const size=(x-start)*width/w;
          const score=size-Math.abs(y-h/2)*.12;
          if(score>(best.get(previous)?.score??0))best.set(previous,{score,size,x:(start+x)*width/(2*w),y:height-(y+.5)*height/h});
        }
        previous=id;start=x;
      }
    }
    for(const [id,label] of this.labels){
      if(retained.has(id))continue;
      let {size=0,x,y}=best.get(id)??{};
      if(size<10*this.widths.get(id)+8){
        // Use the nearest clear strip within the territory, allowing for
        // the actual 12px icon radius rather than the group hit margin.
        for(let j=1;j<h-1;j++){
          let left=0;
          for(let i=0;i<=w;i++){
            const start=4*(j*w+i);
            if(i<w&&unmasked[start]+256*unmasked[start+1]===id)continue;
            const run=(i-left)*width/w;
            const cy=height-(j+.5)*height/h,cx=(left+i)*width/(2*w);
            if(run>size&&!icons.some(icon=>Math.abs(icon.x-cx)<this.widths.get(id)*5+12&&Math.abs(icon.y-cy)<13)){
              size=run;x=cx;y=cy;
            }
            left=i+1;
          }
        }
      }
      const units=Math.max(4,this.widths.get(id));
      const font=Math.min(21,Math.floor((size-8)/units));
      if(font<10 && size<units*10*.74+6){
        label.hidden=true;
        this.anchors.delete(id);
        continue;
      }
      // Condense long names within the available interior on shallow screens.
      label.style.letterSpacing=font<10?'0':'.14em';
      const readable=Math.max(10,font);
      const span=Math.min(size-4,units*readable);
      label.style.maxWidth=span+'px';
      label.style.overflow='hidden';
      label.style.textOverflow='ellipsis';
      // Use the depth of the nearest system along the chosen sightline.
      // A faction centroid can lie far outside a disconnected territory.
      const ndc=new THREE.Vector2(x*2/width-1,1-y*2/height);
      const ray=new THREE.Raycaster();
      ray.setFromCamera(ndc,camera);
      let closest=Infinity,depth;
      for(const center of this.centers.get(id)){
        const d=ray.ray.distanceSqToPoint(center);
        const z=center.clone().project(camera).z;
        if(d<closest&&Math.abs(z)<=1){closest=d;depth=z;}
      }
      if(depth!==undefined){
        const point=new THREE.Vector3(ndc.x,ndc.y,depth).unproject(camera);
        this.anchors.set(id,{point,font:readable,span:span/2});
      }else this.anchors.delete(id);
      this.positionName(id,x,y,readable);
    }
  }
  positionName(id,x,y,font){
    const label=this.labels.get(id);
    label.style.fontSize=font+'px';
    label.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%)';
    label.hidden=false;
  }
  dispose(){
    for(const label of this.labels.values())label.remove();
    this.palette.dispose();
    this.preview.dispose();
    this.target.dispose();
    this.volume.geometry.dispose();
    this.volume.material.dispose();
    this.plane.removeFromParent();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
  }
}
