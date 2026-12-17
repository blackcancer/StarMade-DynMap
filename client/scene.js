import {ui} from './languages.js';
export {ui};
export {bindSearch} from './search.js';
export {workbench} from "./workbench.js";
import {projection,sphere,projectLabel} from './instruments.js';
export {inspectModel} from './instruments.js';
export {icons} from './icons.js';
export {planJumps,decodeView,matchQuery} from '../src/workspace.js';
import {ContactRing} from './contact-ring.js';
import {NavigationLayer} from './navigation.js';
export {ownerColor} from './navigation.js';
export {parseSector,routeMetrics,validSector,sectorCenter} from '../src/navigation.js';
import {sectorLoader} from './sector-view.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {ViewCache} from './view-cache.js';
import {Fleet,previewView} from './fleet.js';
import {MeshStore,fetchMesh} from './mesh-store.js';
import {createSight} from './sight.js';
import {stellarIndex,sunlight} from '../src/solar.js';
import {star} from './stars.js';
import { markerGroups, screenGrid, category, coordinateKey, systemOf, entityPosition, modelIdentity, displayLevel, groupingRadius, physicalSpan, metresToSectors, projectedSpan } from '../src/map-view.js';
import { createNativeEntityView } from './native-view.js';
import { ModelQueue } from '../src/model-queue.js';
export { entityPosition, category, coordinateKey, systemOf, factionName, typeName, summarizeSystem, needsMapWindow, mergeMapWindow } from '../src/map-view.js';

const colors = { player:0xff98cc, ship: 0x8ddce9, station: 0xf5cc83, planet: 0x86dba8, asteroid: 0xb4bccc, other: 0xb7a5e6 };

/** Entity geometry stays at physical scale: coarse meshes at distance, native shapes and textures nearby. */
export class GalaxyScene {
  constructor(container, config, { onSelect, onGroup, onZoom, fetchModel, onSystemSelect, onMove, onHover, onRender }) {
    this.container = container; this.config = config;
    this.callbacks = { onSelect, onGroup, onZoom, fetchModel, onSystemSelect, onMove, onHover, onRender };
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(0x02060e);
    this.range=sphere(this.scene);
    this.sight=createSight(this.scene);
    this.pins=[];
    this.clusterScale=this.lodScale=1;
    this.navigation=new NavigationLayer(this.scene,container);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.0001, 1000000);
    this.camera.position.set(31, 28, 38);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.append(this.renderer.domElement);
    this.labelLayer = document.createElement('div'); this.labelLayer.id = 'labels'; this.container.append(this.labelLayer);
    this.contacts = new Map();
    this.ring=new ContactRing(this.labelLayer,this.callbacks);
    this.labelLayer.addEventListener('wheel', event => {
      event.preventDefault();
      this.renderer.domElement.dispatchEvent(new WheelEvent('wheel', event));
    }, { passive: false });
    this.labelLayer.addEventListener('contextmenu', event => event.preventDefault());
    this.labelLayer.addEventListener('pointerdown', event => {
      if(event.button===2 && event.pointerType!=='touch'){
        event.preventDefault();
        clearTimeout(this.clickTimer);
        this.lastTap=null;
        this.callbacks.onHover(null);
        // OrbitControls captures this pointer on the canvas. Subsequent
        // moves and release arrive there even when the ring closes.
        this.renderer.domElement.dispatchEvent(new PointerEvent('pointerdown',event));
        return;
      }
      this.press = [event.clientX, event.clientY];
    });
    this.labelLayer.addEventListener('click', event => {
      if (event.detail && this.press && Math.hypot(event.clientX-this.press[0], event.clientY-this.press[1]) > 5) return;
      const button = event.target.closest('.contact,.ring-item');
      if (!button) return;
      this.callbacks.onHover(null);
      clearTimeout(this.clickTimer);
      const group = button.group;
      if(this.ring.touch && group.length>1 && this.ring.anchor!==button){
        this.ring.open(button);
        return;
      }
      if (event.detail === 2 || (this.lastTap === button && performance.now()-this.tapTime < 330)) {
        this.lastTap = null;
        this.ring.close();
        this.callbacks.onZoom(group[0].entity);
        return;
      }
      this.lastTap = event.detail ? button : null;
      this.tapTime = performance.now();
      this.clickTimer = setTimeout(() => {
        if (!button.isConnected && !button.dataset.member) return;
        this.ring.close();
        if (group.length > 1) this.callbacks.onGroup(group.map(item => item.entity));
        else this.callbacks.onSelect(group[0].entity);
      }, event.detail && !this.ring.touch ? 340 : 0);
    });
    this.drawnTarget=new THREE.Vector3();
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    this.controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
    this.controls.touches.ONE = THREE.TOUCH.PAN;
    this.controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
    this.controls.zoomToCursor = true;
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.09;
    this.controls.minDistance = 0.25 / config.sectorSize; this.controls.maxDistance = 50000;
    this.controls.addEventListener('change', () => { this.drawDirty = true; });
    this.controls.addEventListener('start', () => { this.ring.close(); this.pendingFocus = null; });
    this.controls.addEventListener('end', () => this.callbacks.onMove(this.controls.target));
    this.scene.add(new THREE.AmbientLight(0xffffff, .45));
    this.sunIndex=new Map();this.starSystems=[];
    this.entityGroup = new THREE.Group(); this.scene.add(this.entityGroup);
    this.systemGroup = new THREE.Group(); this.scene.add(this.systemGroup);
    this.entities = new Map(); this.systems = new Map();
    this.catalog = { revisions: {} }; this.loadSector=sectorLoader(fetchModel,()=>{this.drawDirty=true;}); this.fleet=new Fleet();
    const store=new MeshStore();
    this.modelQueue=new ModelQueue({fetcher:(_,ref)=>fetchMesh(fetchModel,store,ref)});
    this.mode = 'continuous'; this.showGrid = true; this.showModels = true; this.selected = null;
    this.selectedSystem = null; this.modelTimer = 0; this.lastStats = '';
    this.materials = new Map();
    this.loader = new THREE.TextureLoader();
    for (const [kind, color] of Object.entries(colors)) this.materials.set(kind,new THREE.LineBasicMaterial({color,transparent:true,opacity:0.45}));
    this.bounds = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(16, 16, 16)), new THREE.LineBasicMaterial({ color: 0x5a9dad, transparent: true, opacity: 0.35 }));
    this.scene.add(this.bounds); this.bounds.visible = false;
    this.grid = new THREE.GridHelper(160, 40, 0x457193, 0x314d70);
    this.grid.material.transparent = true; this.grid.material.opacity = 0.27;
    this.scene.add(this.grid); this.grid.visible = false;
    this.raycaster = new THREE.Raycaster(); this.pointer = new THREE.Vector2();
    this.renderer.domElement.addEventListener('pointerdown', event => { this.clickStart = event.button === 0 && event.isPrimary ? [event.clientX, event.clientY] : null; });
    this.renderer.domElement.addEventListener('pointerup', event => {
      if (!this.clickStart || Math.hypot(event.clientX - this.clickStart[0], event.clientY - this.clickStart[1]) > 5) return;
      this.clickStart = null;
      const hit = this.pick(event);
      if (hit?.userData.entity) this.callbacks.onSelect(hit.userData.entity);
      else if (hit?.userData.system) this.callbacks.onSystemSelect(hit.userData.system);
    });
    this.renderer.domElement.addEventListener('pointermove', event => {
      if (event.buttons) return;
      const hit = this.pick(event);
      this.renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      this.callbacks.onHover(hit?.userData, event);
    });
    this.renderer.domElement.addEventListener('pointerleave', () => this.callbacks.onHover(null));
    this.renderer.domElement.addEventListener('webglcontextlost', event => {
      event.preventDefault(); this.callbacks.onRender({ contextLost: true });
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.callbacks.onRender({ contextLost: false }));
    this.resizeObserver = new ResizeObserver(() => this.resize()); this.resizeObserver.observe(container);
    this.resize(); this.loadResources(); this.animate();
  }
  async loadResources() {
    const directions = ['posx', 'negx', 'posy', 'negy', 'posz', 'negz'];
    const faces = directions.map(direction => this.config.assets[`sky-${direction}`]);
    if (faces.every(Boolean)) {
      try {
        const texture = await new THREE.CubeTextureLoader().loadAsync(faces);
        texture.colorSpace = THREE.SRGBColorSpace; this.scene.background = texture;
        this.scene.backgroundIntensity = 0.48;this.drawDirty=true;
      } catch { /* A plain space background keeps navigation available with optional resources missing. */ }
    }
  }
  resize() {
    this.ring.close();
    const width = Math.max(1, this.container.clientWidth), height = Math.max(1, this.container.clientHeight);
    this.viewportHeight=height;
    this.drawDirty=true; this.camera.aspect = width / height; this.camera.updateProjectionMatrix(); this.renderer.setSize(width, height);
  }
  pick(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.viewCamera??this.camera);
    const candidates = [...this.entities.values()].filter(marker => marker.visible && marker.userData.modelView?.root.visible).map(marker => marker.userData.modelView.root);
    if (this.systemGroup.visible) candidates.push(...this.systems.values());
    const hits = this.raycaster.intersectObjects(candidates, true);
    for (const hit of hits) {
      let visible = true;
      for (let parent = hit.object; parent; parent = parent.parent) if (!parent.visible) visible = false;
      if (!visible) continue;
      let object = hit.object;
      while (object && !object.userData.entity && !object.userData.system) object = object.parent;
      if (object) return object;
    }
    return null;
  }
  groupContacts = markerGroups();
  drawContacts(points) {
    const distance=this.camera.position.distanceTo(this.controls.target);
    const radius = groupingRadius(distance)*this.clusterScale;
    const groups = this.groupContacts(points.filter(p=>!p.entity.lastSeen), radius, this.selected?.id);
    for(const point of points)if(point.entity.lastSeen&&point.inView)groups.push([point]);
    const placed = [], grid = screenGrid();
    const width=this.container.clientWidth,height=this.container.clientHeight;
    const keep = new Set();
    for (const group of groups) {
      const anchor = group.find(item => item.inView);
      if (!anchor) continue;
      const { id } = group[0];
      const {entity}=anchor;
      if (anchor !== group[0]) group.unshift(...group.splice(group.indexOf(anchor),1));
      // Leave the physical positions intact. Offset only overlapping hit targets.
      let x = anchor.px, y = anchor.py;
      const prior=this.contacts.get(id);
      // Reuse a free offset while neighbours overlap, avoiding a different
      // slot for every small change in camera angle or zoom.
      if(prior?.offset && grid.near(x,y,46)){
        x+=prior.offset.x;
        y+=prior.offset.y;
        if(x<20 || x>width-26 || y<26 || y>height-20){
          x=anchor.px;y=anchor.py;
        }
      }
      for (let i=1; i<=96 && grid.near(x,y,42); i++) {
        const radius = 43 * Math.ceil(i/8);
        x = Math.min(width-26,Math.max(20,anchor.px+radius*Math.cos(i*2.4)));
        y = Math.min(height-20,Math.max(26,anchor.py+radius*Math.sin(i*2.4)));
      }
      placed.push({x,y}); grid.add(x,y);
      const selected = id === this.selected?.id;
      keep.add(id);
      let button = this.contacts.get(id);
      if (!button) {
        button = document.createElement('button');
        button.dataset.contact = id;
        button.onpointerenter = event => {
          const items = button.group;
          if(event.pointerType==='touch')return;
          this.ring.touch=false;
          if(items.length>1)this.ring.open(button);
          else this.callbacks.onHover({entity:items[0].entity},event);
        };
        button.onpointerleave = event => {
          if(this.ring.anchor===button)this.ring.leave(event);
          else this.callbacks.onHover(null);
        };
        this.contacts.set(id, button);
        this.labelLayer.append(button);
      }
      button.group = group;
      const members=group.map(item=>item.id).sort().join(',');
      if(button.dataset.members!==members)button.dataset.members=members;
      if(this.ring.anchor===button && this.ring.members!==button.dataset.members)this.ring.close();
      button.offset=x===anchor.px && y===anchor.py?null:{x:x-anchor.px,y:y-anchor.py};
      if(this.ring.anchor===button){x=button.point.x;y=button.point.y;}
      button.point={x,y};
      const kind = category(entity);
      const classes = 'contact ' + kind + (entity.predicted?' predicted':'') + (entity.type===16?' stellar':'') + (selected ? ' focused' : '')+(this.ring.anchor===button?' expanded':'')+(entity.lastSeen?' last-seen':'');
      if(button.className!==classes)button.className=classes;
      button.style.transform = 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px)';
      const name = group.length > 1 ? group.length + (ui(' entités')) : entity.name || entity.uid || 'Entité';
      const label=entity.lastSeen?name+(ui(' · Dernière position connue')):name;
      if(button.getAttribute('aria-label')!==label)button.setAttribute('aria-label',label);
      if(button.dataset.size!==String(group.length))button.dataset.size=group.length;
      if(this.names && group.length===1){
        if(button.dataset.name!==name)button.dataset.name=name;
      }else if(button.dataset.name!==undefined)delete button.dataset.name;
      const signature = kind + ':' + group.length;
      if (button.dataset.symbol !== signature) {
        button.dataset.symbol = signature;
        button.innerHTML = '<i></i>' + (group.length > 1 ? '<b>' + group.length + '</b>' : '');
      }
    }
    for (const [id, button] of this.contacts) if (!keep.has(id)) {
      if(this.ring.anchor===button)this.ring.close();
      button.remove();
      this.contacts.delete(id);
    }
    return placed;
  }
  moving=new Map();
  animate() {
    this.frame = requestAnimationFrame(() => this.animate());
    // Decay in wall time, even when WebGL is running in software.
    const now=performance.now();
    const elapsed=Math.max(1,now-(this.lastFrame??now-16));
    this.lastFrame=now;
    this.controls.dampingFactor=1-Math.pow(.91,elapsed*.06);
    this.controls.update();
    for(const [marker,move] of this.moving){
      const progress=Math.min(1,(performance.now()-move.start)/350);
      marker.position.lerpVectors(move.from,move.to,progress);
      if(progress===1)this.moving.delete(marker);
      this.drawDirty=true;
    }
    // OrbitControls can move 0.001 sectors (16 m) before emitting change.
    // Accumulate subpixel pan against the last drawn target, including inertia.
    const targetDistance=this.camera.position.distanceTo(this.controls.target);
    const tolerance=.02*targetDistance/(this.viewportHeight*this.camera.projectionMatrix.elements[5]);
    if(this.drawnTarget.distanceToSquared(this.controls.target)>tolerance*tolerance)this.drawDirty=true;
    if (!this.drawDirty && this.lastFlags === [this.showGrid,this.showModels,this.selected?.id].join() && performance.now() - this.lastCheck < 150) return;
    this.lastCheck=performance.now();
    this.lastFlags = [this.showGrid,this.showModels,this.selected?.id].join();
    const points = [];
    const width = this.container.clientWidth;
    this.camera.near=Math.max(0.01/this.config.sectorSize,targetDistance/10000);
    this.camera.far=Math.max(1000,targetDistance*20);this.camera.updateProjectionMatrix();
    const camera=this.viewCamera=projection(this,targetDistance);
    camera.updateMatrixWorld(true);
    this.range.position.copy(this.rangeOrigin??this.controls.target);
    const height = Math.max(this.container.clientHeight, 1);
    let meshes = 0, visible = 0, native = 0, icons = 0, screenIcons = 0;
    const viewPoint = new THREE.Vector3();
    for (const marker of this.entities.values()) {
      if (!marker.visible) continue;
      visible++;
      const data=marker.userData;
      const icon = data.icon;
      icon.position.copy(data.modelCenter ?? data.placeholder.position);
      viewPoint.copy(marker.position).add(icon.position).applyMatrix4(camera.matrixWorldInverse);
      const depth = -viewPoint.z;
      const span = data.modelSpan ?? physicalSpan(data.entity) / this.config.sectorSize;
      const pixels = projectedSpan(span, this.orthographic?targetDistance:depth, height, this.camera.fov)*this.lodScale;
      // A turret can be in front of the camera while the station centre
      // is behind it. Keep an intersecting hull visible at close range.
      data.wanted = !data.entity.lastSeen && this.showModels && (depth > 0 || depth > -span/2 && data.modelView && viewPoint.length()<span) ? displayLevel(Math.max(0,(viewPoint.length()-span/2)*this.config.sectorSize)/this.lodScale, pixels, data.modelLevel, icon.visible) : null;
      // The inspection camera frames the hull at 2.5 spans. Large stations
      // can fill the screen while the surface is still over 250 metres away.
      if(category(data.entity)==='station' && data.entity.id===this.selected?.id && data.wanted!=null &&
         pixels>=112 && viewPoint.length()<=span*(data.modelLevel===0?3:2.6))data.wanted=0;
      const ready = Boolean(data.modelView && data.wanted !== null);
      icon.visible = !ready;
      if (icon.visible) {
        icons++;
        const point = viewPoint.applyMatrix4(camera.projectionMatrix);
        const inView = depth > 0 && point.z >= -1 && point.z <= 1 && Math.abs(point.x) < 1 && Math.abs(point.y) < 1;
        if (inView) screenIcons++;
        const {x,y,z} = marker.position;
        points.push({id:data.entity.id, entity:data.entity, x,y,z,inView,px:(point.x+1)*width/2,py:(1-point.y)*height/2});
      }
      if(data.modelView) {
        data.modelView.root.visible=ready;
        if(ready) {
          const offsets=this.lightOffsets(data.entity,marker.position);
          data.modelView.update(camera,this.renderer,offsets,this.config.sectorSize,
            data.entity.id===this.selected?.id?2048:512);
          meshes++;
          if(data.modelLevel===0) native++;
        }
      }
      data.placeholder.visible=data.entity.type!=='player'&&!data.entity.lastSeen && !data.entity.predicted && data.entity.id===this.selected?.id && (!data.modelView || !this.showModels);
    }
    const selected = this.entities.get(this.selected?.id);
    const inspecting = selected?.visible && selected.userData.modelView && this.showModels && !selected.userData.icon.visible;
    this.labelLayer.classList.toggle('inspecting', Boolean(inspecting));
    const iconsOnMap=this.drawContacts(points);
    this.navigation.update(this.renderer,camera,width,height,targetDistance,iconsOnMap);
    this.bounds.visible = Boolean(this.selectedSystem && this.showGrid && this.boundaries!==false);
    this.grid.visible = this.sectorGrid!==false && this.showGrid && targetDistance > 1;
    this.grid.position.set(Math.round(this.controls.target.x/4)*4, Math.floor(this.controls.target.y/16)*16-0.5, Math.round(this.controls.target.z/4)*4);
    if (performance.now() - this.modelTimer >= 145) { this.modelTimer = performance.now(); this.loadNearbyModels(); }
    const cameraState=[...this.camera.position.toArray().map(value=>value.toFixed(9)),...this.camera.quaternion.toArray().map(value=>value.toFixed(7)),this.showModels,this.showGrid,meshes,native,this.selected?.id,this.mode].join(':');
    if(cameraState!==this.lastCameraState || (!selected?.userData.entity.terrain && performance.now()-(this.lastDraw??0)>250) || this.drawDirty) {
      this.drawnTarget.copy(this.controls.target);
      this.lastCameraState=cameraState;this.lastDraw=performance.now();this.drawDirty=false;
      this.container.dataset.sight=this.sight.update(camera,width,height,width<=760?104:112,this.showSight);
      this.fleet.draw(this.scene,camera,this.entities.values(),this.renderer);
      for(const pin of this.pins)projectLabel(pin.node,pin.position,camera,width,height);
      this.afterDraw?.(camera,width,height,selected);
    }
    this.container.dataset.triangles = String(this.renderer.info.render.triangles);
    this.container.dataset.visibleEntities = String(visible); this.container.dataset.modelCount = String(meshes); this.container.dataset.nativeCount=String(native);
    this.container.dataset.entityIcons=String(icons);
    this.container.dataset.screenIcons=String(screenIcons);
    this.container.dataset.loadedSystems=String(new Set([...this.entities.values()].filter(marker => marker.visible).map(marker => coordinateKey(systemOf(marker.userData.entity)))).size);
    this.container.dataset.sceneId=this.scene.uuid;
    const distanceMetres=this.camera.position.distanceTo(this.controls.target)*this.config.sectorSize;
    this.container.dataset.cameraDistanceMetres=String(distanceMetres);
    const selectedMarker=this.entities.get(this.selected?.id);
    this.container.dataset.selectedRender = selectedMarker?.userData.modelView?.root.visible ? (selectedMarker.userData.modelLevel === 0 ? 'native' : 'lod') : 'icon';
    this.container.dataset.selectedLevel=String(selectedMarker?.userData.modelLevel ?? 'pending');
    this.container.dataset.selectedScale=String(selectedMarker?.userData.modelView?.root.scale.x ?? 0);
    this.container.dataset.selectedSpanMetres=String((selectedMarker?.userData.modelSpan ?? 0)*this.config.sectorSize);
    this.container.dataset.selectedIcon=String(selectedMarker?.userData.icon.visible ?? false);
    this.container.dataset.selectedIconPixels=String(this.contacts.get(this.selected?.id)?.offsetWidth ?? 0);
    if (selectedMarker) {
      const point = selectedMarker.position.clone().add(selectedMarker.userData.icon.position).project(camera);
      this.container.dataset.selectedScreenX=String((point.x + 1) * this.container.clientWidth / 2);
      this.container.dataset.selectedScreenY=String((1 - point.y) * height / 2);
    }
    const stats = `${this.container.dataset.terrain}:${visible}:${icons}:${meshes}:${native}:${this.mode}:${Math.round(distanceMetres)}`;
    if (stats !== this.lastStats) { this.lastStats = stats; this.callbacks.onRender({ visible, icons, meshes, native, distanceMetres, mode: this.mode }); }
  }
  settleControls() {
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = damping;
  }
  setCenter(x, y, z) {
    this.ring.close();
    this.settleControls();
    const next = new THREE.Vector3(x, y, z), delta = next.clone().sub(this.controls.target);
    this.controls.target.copy(next); this.camera.position.add(delta); this.controls.update();
  }
  zoom(factor) {
    this.ring.close();
    this.settleControls();
    const offset = this.camera.position.clone().sub(this.controls.target).multiplyScalar(factor);
    offset.clampLength(this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).add(offset); this.controls.update();
  }
  focusSystem(system) {
    this.inspectSystem(system);
    const center=system.stars?.[0];
    if(center)this.setCenter(center.x,center.y,center.z);
    else this.setCenter(system.x*16+7.5,system.y*16+7.5,system.z*16+7.5);
    this.zoom(24 / this.camera.position.distanceTo(this.controls.target));
  }
  inspectSystem(system) {
    this.selectedSystem = system;
    this.bounds.position.set(system.x * 16 + 7.5, system.y * 16 + 7.5, system.z * 16 + 7.5);
    this.grid.position.copy(this.bounds.position).add(new THREE.Vector3(0, -8, 0));
  }
  showGalaxy() { this.selectedSystem = null; this.zoom(85 / this.camera.position.distanceTo(this.controls.target)); }
  focusZone(entity) {
    this.pendingFocus = null;
    const marker = this.entities.get(entity.id);
    const center = marker.position.clone().add(marker.userData.icon.position);
    this.setCenter(...center.toArray());
    this.zoom(0.25);
  }
  focusEntity(entity) {
    this.pendingFocus = this.entities.get(entity.id)?.userData.modelView ? null : entity.id; this.selected = entity; this.inspectSystem(systemOf(entity));
    this.setCenter(...entityPosition(entity, this.config.sectorSize));
    const data=this.entities.get(entity.id)?.userData;
    if(data?.modelCenter) this.setCenter(...data.modelCenter.clone().add(new THREE.Vector3(...entityPosition(entity,this.config.sectorSize))).toArray());
    const span=data?.modelSpan*this.config.sectorSize || physicalSpan(entity);
    this.zoom(Math.max(span*2.5,5) / this.config.sectorSize / this.camera.position.distanceTo(this.controls.target));

  }
  setPins(items){
    for(const pin of this.pins)pin.node.remove();
    this.pins=items.map(({node,x,y,z})=>{
      this.container.append(node);
      return {node,position:new THREE.Vector3(x,y,z)};
    });
    this.drawDirty=true;
  }
  setSelected(entity) { this.selected = entity; }
  lightOffsets(entity,position){
    return sunlight(this.sunIndex,entity,position,this.config.sectorSize);
  }
  setSystems(systems) {
    this.starSystems=systems;
    this.sunIndex=stellarIndex(systems,Array.from(this.entities.values(),m=>m.userData.entity),this.config.sectorSize);
    this.drawDirty=true;
    const next=new Set();
    for(const system of systems){
      if(![4,5,8,9].includes(system.type))continue;
      const centers=system.stars??[{x:system.x*16+7.5,y:system.y*16+7.5,z:system.z*16+7.5}];
      centers.forEach((point,index)=>{
        const key=coordinateKey(system)+':'+system.type+':'+index;
        next.add(key);
        let marker=this.systems.get(key);
        if(!marker){
          marker=star(system.type);
          this.systems.set(key,marker);
          this.systemGroup.add(marker);
        }
        marker.position.set(point.x,point.y,point.z);
        marker.userData.system=system;
      });
    }
    for(const [key,marker] of this.systems)if(!next.has(key)){
      marker.removeFromParent();this.systems.delete(key);
    }
    this.container.dataset.stellarBodies=String(next.size);
  }
  setData(entities, sectors, filter) {
    this.sunIndex=stellarIndex(this.starSystems,entities,this.config.sectorSize);
    const next = new Set();
    for (const entity of entities) {
      next.add(entity.id);
      let marker = this.entities.get(entity.id);
      if (!marker) {
        marker = new THREE.Group();
        const placeholder=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1,1,1)),this.materials.get(category(entity)));
        marker.add(placeholder);
        marker.userData.icon = { position: new THREE.Vector3(), visible: true };
        marker.userData.placeholder=placeholder;this.entityGroup.add(marker);this.entities.set(entity.id,marker);
      }
      const destination=new THREE.Vector3(...entityPosition(entity,this.config.sectorSize));
      if(!this.moving.get(marker)?.to.equals(destination)){
        this.moving.delete(marker);
        const distance=marker.position.distanceTo(destination);
        if(entity.live && marker.userData.entity && distance>0 && distance<2){
          this.moving.set(marker,{from:marker.position.clone(),to:destination,start:performance.now()});
        }else marker.position.copy(destination);
      }
      if(entity.lastSeen && !marker.userData.entity?.lastSeen){
        this.moving.delete(marker);marker.position.copy(destination);
        const data=marker.userData;
        this.views.forget(data);
        data.bake?.abort();data.modelView?.dispose();data.modelView=data.loaded=data.request=data.modelCenter=data.modelSpan=null;
        if(this.pendingFocus===entity.id)this.pendingFocus=null;
        if(this.ring.anchor?.group.some(p=>p.entity.id===entity.id))this.ring.close();
      }
      marker.userData.entity = entity;
      const placeholder=marker.userData.placeholder;
      placeholder.material=this.materials.get(category(entity));

      const dimensions=entity.dimensions;
      if(dimensions) {
        placeholder.scale.set(...[0,1,2].map(axis=>metresToSectors(Math.max(1,Math.abs(dimensions[axis+3]-dimensions[axis])*32),this.config.sectorSize)));
        placeholder.position.set(...[0,1,2].map(axis=>metresToSectors((dimensions[axis+3]+dimensions[axis])*16,this.config.sectorSize)));
      } else placeholder.scale.setScalar(metresToSectors(1,this.config.sectorSize));

      marker.visible = filter(entity);
    }
    for (const [id, marker] of this.entities) if (!next.has(id)) {
      this.moving.delete(marker);
      this.views.forget(marker.userData);
      marker.userData.bake?.abort();marker.userData.modelView?.dispose(); marker.userData.placeholder.geometry.dispose(); marker.removeFromParent(); this.entities.delete(id);
    }
    this.drawDirty=true;this.loadNearbyModels();
  }
  modelReference(entity) { if(entity.lastSeen)return null; if(entity.predicted)return entity.terrain?{key:entity.id,revision:1}:null; return entity.modelRevision ? {key:'public:'+entity.id,revision:entity.modelRevision} : modelIdentity(entity,this.catalog); }
  setModelCatalog(catalog) { this.catalog = {revisions:{}, ...catalog}; this.loadNearbyModels(); }
  views=new ViewCache();
  loadNearbyModels() {
    if (!this.showModels) return;
    const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.viewCamera.projectionMatrix,this.viewCamera.matrixWorldInverse));
    const sphere=new THREE.Sphere();
    const nearby=[...this.entities.values()].filter(marker=>{
      const {entity,wanted,modelSpan,modelCenter}=marker.userData;
      if(!marker.visible||wanted==null||!this.modelReference(entity))return false;
      if(entity.id===this.selected?.id)return true;
      if(entity.predicted&&this.camera.position.distanceTo(marker.position)>=.12)return false;
      sphere.center.copy(marker.position);
      if(modelCenter)sphere.center.add(modelCenter);
      sphere.radius=(modelSpan??physicalSpan(entity)/this.config.sectorSize)*Math.sqrt(3)/2;
      return frustum.intersectsSphere(sphere);
    })
      .sort((a,b)=>Number(b.userData.entity.id===this.selected?.id)-Number(a.userData.entity.id===this.selected?.id)||this.camera.position.distanceToSquared(a.position)-this.camera.position.distanceToSquared(b.position)).slice(0,32);
    const retained=new Set(nearby);
    for(const marker of this.entities.values()) if(!retained.has(marker)) {
      const data=marker.userData;data.bake?.abort();data.request=null;
      if(data.modelView && (data.wanted !== null || data.entity.id !== this.selected?.id)) this.views.park(data);
    }
    nearby.forEach(marker=>{
      const data=marker.userData;
      const ref=this.modelReference(data.entity);
      const prefix=ref.key+':'+ref.revision+':';
      const {entity,wanted}=data;
      if(data.loaded!==prefix+wanted&&this.views.restore(marker,prefix,wanted)!==undefined){
        if(this.pendingFocus===entity.id)this.pendingFocus=null;
        this.drawDirty=true;
      }
      const step=data.modelView ? Math.floor(data.modelLevel/2) : 4;
      // Once framed, skip the two costly intermediate station transfers.
      const direct=entity.terrain||wanted===0&&(
        entity.dockedTo&&entity.id===this.selected?.id||category(entity)==='station'&&data.modelView);
      this.loadEntityModel(marker,direct?wanted:Math.max(step,wanted));
    });
  }
  async loadEntityModel(marker,level=marker.userData.wanted) {
    const data = marker.userData, entity = data.entity;
    const reference = this.modelReference(entity);
    const key = `${reference.key}:${reference.revision}:${level}`;
    if (data.loaded === key) { data.bake?.abort();data.request = null; return; }
    if (data.request === key || performance.now() < (data.retryAt ?? 0)) return;
    data.bake?.abort();
    const bake=data.bake=new AbortController();
    data.request = key;
    try {
      let view;
      if(entity.terrain){
        this.container.dataset.terrain='loading';
        view=await this.loadSector(entity,level);
        this.container.dataset.terrain=view.root.children.length?'ready':'empty';
      }else{
        const model = await this.modelQueue.load({ name: key, priority:entity.id===this.selected?.id?2:1, url: `/api/entity/${entity.id}/model?level=${level}` });
        if (this.entities.get(entity.id) !== marker || bake.signal.aborted || data.request !== key || model.revision !== reference.revision) return;
        view = level===0 ? await createNativeEntityView(model.mesh,bake.signal) : previewView(entity.id,level,model.mesh);
        view.signature=reference.revision+':'+level;
      }
      if(this.entities.get(entity.id)!==marker || bake.signal.aborted || data.request!==key) {view.dispose();return;}
      const box = new THREE.Box3().setFromObject(view.root);
      if (box.isEmpty()) { view.dispose(); data.retryAt = entity.terrain?Infinity:performance.now() + 30000; return; }
      const size = box.getSize(new THREE.Vector3()); const scale = 1 / this.config.sectorSize;
      const first=!data.modelView;
      this.views.park(data);
      view.root.scale.setScalar(scale); data.modelCenter=box.getCenter(new THREE.Vector3()).multiplyScalar(scale);
      if (this.pendingFocus === entity.id && this.selected?.id === entity.id && first) {
        this.pendingFocus = null;
        this.setCenter(...data.modelCenter.clone().add(marker.position).toArray());
        this.zoom(Math.max(Math.max(size.x,size.y,size.z)*scale*2.5,5*scale) / this.camera.position.distanceTo(this.controls.target));
      }
      marker.add(view.root); data.modelView = view; data.modelSpan = Math.max(size.x, size.y, size.z) * scale; data.loaded = key; data.modelLevel = level;
      data.placeholder.visible=false;this.drawDirty=true;
    } catch (error) { if(bake.signal.aborted)return; if(entity.terrain)this.container.dataset.terrain='error'; data.retryAt = performance.now() + 30000; this.container.dataset.modelError = error.message; }
    finally { if (data.bake === bake) {data.bake=null;data.request=null;} }
  }
}
