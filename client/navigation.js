import * as THREE from 'three';
import {TerritoryOverlay} from './nebula.js';
import {territoryFaces,influence} from '../src/navigation.js';

export function ownerColor(id){
  return ({0:'#98acc4','-10000000':'#42dfcc','-9999999':'#ff845c','-9999998':'#b69aff'})[id] ??
    '#' + new THREE.Color().setHSL((Math.abs(id)*0.618034)%1,0.78,0.57).getHexString();
}

function clear(group){
  for(const item of group.children){item.dispose?.();item.geometry.dispose();item.material.dispose();}
  group.clear();
}

function surface(points,colors,lines){
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  const options={vertexColors:true,transparent:true,opacity:lines?0.48:0.065,depthWrite:false,side:THREE.DoubleSide};
  return lines?new THREE.LineSegments(geometry,new THREE.LineBasicMaterial(options)):
    new THREE.Mesh(geometry,new THREE.MeshBasicMaterial(options));
}

export class NavigationLayer{
  territories=new THREE.Group();
  network=new THREE.Group();
  track=new THREE.Group();
  admin=new THREE.Group();
  route=new THREE.Group();
  labels=[];
  fleetSteps=[];
  constructor(scene,container){
    scene.add(this.territories,this.route,this.network,this.track,this.admin);
    this.container=container;
  }
  adminOverlay({route,zones,dots,weights,protectedSectors}){
    clear(this.admin);
    for(const {label} of this.fleetSteps)label.remove();
    this.fleetSteps=route.map((point,i)=>{
      const label=document.createElement('span');
      label.className='fleet-step';
      label.textContent=String(i+1);
      this.container.append(label);
      return {label,position:new THREE.Vector3(...point)};
    });
    const style={transparent:true,opacity:.8,depthWrite:false};
    const geometry=values=>new THREE.BufferGeometry().setFromPoints(values.map(p=>new THREE.Vector3(...p)));
    if(route.length>1)this.admin.add(new THREE.Line(geometry(route),new THREE.LineBasicMaterial({...style,color:0xffae55})));
    const groups=[[],[],[],[]],peak=Math.max(1,...weights);
    dots.forEach((point,i)=>groups[peak===1?0:Math.floor(3*Math.sqrt(weights[i]/peak))].push(point));
    const mark=(points,color,size)=>{
      if(points.length)this.admin.add(new THREE.Points(geometry(points),new THREE.PointsMaterial({...style,color,size,sizeAttenuation:false})));
    };
    groups.forEach((points,i)=>mark(points,0xff9842,6+i*4));
    mark(protectedSectors,0xba9aff,9);
    const edges=[];
    for(const [a,b] of zones){
      const min=new THREE.Vector3(...a).min(new THREE.Vector3(...b)).addScalar(-.5);
      const max=new THREE.Vector3(...a).max(new THREE.Vector3(...b)).addScalar(.5);
      const box=new THREE.Box3Helper(new THREE.Box3(min,max));
      box.updateMatrixWorld();
      const p=box.geometry.getAttribute('position');
      for(const i of box.geometry.index.array)edges.push(new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(box.matrixWorld));
      box.dispose();
    }
    if(edges.length)this.admin.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(edges),new THREE.LineBasicMaterial({...style,color:0x42dfcc})));
    this.container.dataset.adminProtected=String(protectedSectors.length);
    this.container.dataset.adminLayers=[route.length,zones.length,dots.length].join('/');
  }
  showTrack(points,positions,index){
    clear(this.track);
    delete this.container.dataset.trackLegs;
    if(!points.length)return;
    const vertices=[];
    for(let i=1;i<points.length;i++){
      if(!points[i].start)vertices.push(...positions[i-1],...positions[i]);
    }
    const geometry=values=>{
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(values,3));
      return g;
    };
    const style={color:0xf5abff,transparent:true,opacity:.85,depthWrite:false,depthTest:false};
    const line=new THREE.LineSegments(geometry(vertices),new THREE.LineDashedMaterial({...style,dashSize:.14,gapSize:.07}));
    line.computeLineDistances();
    const dots=(values,size,color)=>new THREE.Points(geometry(values),new THREE.PointsMaterial({...style,color,size,sizeAttenuation:false}));
    this.track.add(line,dots(positions.flat(),5,style.color),dots(positions[index],11,0xffffff));
    this.container.dataset.trackLegs=String(vertices.length/6);
  }
  showOwners(systems,filter,exact,owners){
    const stamp=JSON.stringify([filter,exact,systems.map(s=>[s.x,s.y,s.z,s.faction,s.ownerName])]);
    if(this.last===stamp)return;
    this.last=stamp;
    this.overlay?.dispose();this.overlay=null;
    clear(this.territories);
    const clouds=filter&&!exact?influence(systems,filter):[];
    this.container.dataset.clouds=String(clouds.length);
    if(clouds.length){
      this.overlay=new TerritoryOverlay(clouds,ownerColor,this.container,owners);
      this.territories.add(this.overlay.plane);
    }
    const faces=filter&&exact?territoryFaces(systems,filter):[];
    this.container.dataset.boundaries=String(faces.length);
    if(!faces.length)return;
    const points=[],colors=[],edges=new Map();
    for(const {center,axis,faction} of faces){
      const color=new THREE.Color(ownerColor(faction)).toArray();
      const corners=[[-8,-8],[8,-8],[8,8],[-8,8]].map(([u,v])=>{
        const p=center.slice();
        p[(axis+1)%3]+=u;
        p[(axis+2)%3]+=v;
        return p;
      });
      for(const index of [0,1,2,0,2,3]){
        points.push(...corners[index]);colors.push(...color);
      }
      for(let i=0;i<4;i++){
        const pair=[corners[i],corners[(i+1)%4]].sort();
        const key=[faction,axis,...pair].join();
        if(edges.has(key))edges.delete(key);
        else edges.set(key,{pair,color});
      }
    }
    const lines=[],tints=[];
    for(const {pair,color} of edges.values()){
      lines.push(...pair[0],...pair[1]);tints.push(...color,...color);
    }
    this.territories.add(surface(points,colors,false),surface(lines,tints,true));
  }
  connections(links,trade){
    const stamp=JSON.stringify([links,trade]);
    if(this.lastNetwork===stamp)return;
    this.lastNetwork=stamp;
    clear(this.network);
    this.container.dataset.connections=String(links.length+trade.length);
    for(const [list,color] of [[links.filter(l=>l.type===0),0x6cdcfa],[links.filter(l=>l.type===1),0xc399ff],[trade,0xffbd65]]){
      if(!list.length)continue;
      const vertices=[];
      for(const {from,to} of list){
        const a=new THREE.Vector3(from.x,from.y,from.z);
        const b=new THREE.Vector3(to.x,to.y,to.z);
        const d=b.clone().sub(a);
        const tip=a.clone().addScaledVector(d,.65);
        const wing=d.clone().cross(Math.abs(d.y)<.9*d.length()?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0)).multiplyScalar(.018);
        const base=tip.clone().addScaledVector(d,-.04);
        vertices.push(a,b,base.clone().add(wing),tip,base.sub(wing),tip);
      }
      const geometry=new THREE.BufferGeometry().setFromPoints(vertices);
      this.network.add(new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color,transparent:true,opacity:.63,depthWrite:false})));
    }
  }
  setRoute(points){
    clear(this.route);
    for(const {label} of this.labels)label.remove();
    this.labels=points.map(({x,y,z},i)=>{
      const label=document.createElement('span');
      label.className='waypoint';
      label.textContent=String(i+1);
      this.container.append(label);
      return {label,position:new THREE.Vector3(x,y,z)};
    });
    if(points.length<2)return;
    const vertices=[];
    for(let i=1;i<points.length;i++)vertices.push(this.labels[i-1].position,this.labels[i].position);
    const path=new THREE.BufferGeometry().setFromPoints(vertices);
    path.setAttribute('color',new THREE.Float32BufferAttribute(new Array(vertices.length*3).fill(1),3));
    this.route.add(new THREE.LineSegments(path,new THREE.LineBasicMaterial({vertexColors:true,depthTest:false,transparent:true,opacity:0.95})));
  }
  warnLegs(indices,gates=[]){
    const line=this.route.children[0];
    if(!line)return;
    const colors=line.geometry.attributes.color;
    const color=new THREE.Color();
    for(let i=1;i<this.labels.length;i++){
      const warning=indices.includes(i);
      this.labels[i].label.classList.toggle('over-range',warning);
      color.setHex(warning?0xff534a:gates.includes(i)?0x6cdcfa:0xffc356);
      color.toArray(colors.array,(i-1)*6);
      color.toArray(colors.array,(i-1)*6+3);
    }
    colors.needsUpdate=true;
  }
  update(renderer,camera,width,height,distance,icons=[]){
    if(this.overlay){
      const uniforms=this.overlay.plane.material.uniforms;
      uniforms.tintScale.value=this.opacity??1;
      uniforms.outline.value=this.outline===false?0:1;
    }else for(const item of this.territories.children){
      if(item.isLineSegments)item.visible=this.outline!==false;
      else item.material.opacity=.065*(this.opacity??1);
    }
    this.overlay?.draw(renderer,camera,width,height,distance,icons);
    this.territories.visible=true;
    this.projectSteps(this.fleetSteps,camera,width,height,true);
    this.projectSteps(this.labels,camera,width,height,this.route.visible);
  }
  projectSteps(steps,camera,width,height,visible){
    for(const {label,position} of steps){
      const p=position.clone().project(camera);
      label.hidden=!visible || Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))>1;
      if(!label.hidden)label.style.transform='translate('+((1+p.x)*width/2)+'px,'+((1-p.y)*height/2)+'px) translate(-50%,-50%)';
    }
  }
}
