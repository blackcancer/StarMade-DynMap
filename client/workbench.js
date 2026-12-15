import {carrierRange} from './carrier-range.js';
import {adminView} from '../src/admin-view.js';
import {movementTools} from './movement.js';
import {viewScale} from '../src/view-scale.js';
import {transitTools} from './transit.js';
import {bookmarkSync} from './bookmarks.js';
import {navigationTools} from './guidance.js';
import {tripHistory,readTrips,overRange} from '../src/trips.js';
import {icons} from './icons.js';
import {localMatches,decodeView,matchQuery} from '../src/workspace.js';
import {category,coordinateKey,entityPosition,systemOf,typeName,factionName} from '../src/map-view.js';
import {sectorCenter,validSector} from '../src/navigation.js';
import {inspectModel} from './instruments.js';
import {translate,ui,language} from './languages.js';

const $=s=>document.querySelector(s);
const all=s=>[...document.querySelectorAll(s)];
const root=document.documentElement;
const mobile=()=>matchMedia('(max-width:760px)').matches;
const axes=['x','y','z'];
const xyz=p=>axes.map(k=>p[k]).join(' / ');
const asArray=p=>axes.map(k=>p[k]);
const name=e=>e.name||e.uid||typeName(e);
function button(label,fn,icon){
  const b=document.createElement('button');
  if(icon)b.innerHTML='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[icon]+'"/></svg>';
  b.append(label);b.onclick=fn;
  return b;
}
function sheet(title,...content){
  $('#sheet-title').textContent=title;
  $('#sheet-body').replaceChildren(...content);
  $('#sheet').showModal();
}
let timeout;
function notice(message){
  $('#notice').textContent=message;
  $('#notice').hidden=false;
  clearTimeout(timeout);
  timeout=setTimeout(()=>$('#notice').hidden=true,3500);
}
function read(key){
  try{return JSON.parse(localStorage.getItem(key))??{};}catch{return {};}
}
const options={player:'Joueurs',ship:'Vaisseaux',station:'Stations',planet:'Planètes',asteroid:'Astéroïdes',other:'Autres',stars:'Étoiles',names:'Noms des entités',starNames:'Noms des étoiles',grid:'Grille',sight:'Repère de visée',bounds:'Limites système',models:'Modèles 3D',regions:'Territoires',outlines:'Frontières',labels:'Noms des factions',trip:'Itinéraire',pins:'Repères',forecasts:'Prévisions'};
const sliders=['cluster','lod','shine','opacity','icon-size'];
const defaults=Object.fromEntries(Object.keys(options).map(k=>[k,!['names','regions','starNames'].includes(k)]));
for(const key of sliders)defaults[key]=100;
const profiles={
  Standard:{},Exploration:{ship:false,other:false,starNames:true},
  Tactique:{planet:false,asteroid:false,other:false,regions:true,forecasts:false},
  Politique:{player:false,ship:false,planet:false,asteroid:false,station:false,other:false,regions:true,grid:false},
  Navigation:{asteroid:false,other:false,starNames:true,grid:false},
  Cinématique:{grid:false,bounds:false,trip:false,pins:false},
  Administration:{names:true,regions:true}
};

export function workbench(api){
  const {scene,state,config,session,isAdmin,render,select,goSector,focusSystem,contacts,drawTrip,route,current,refreshOwners}=api;
  const {camera,controls,container}=scene;
  let key,prefs,layer,custom,following,preview,measureStart,frame;
  const owners=new Map(),marked=new Set();
  let query=matchQuery(''),trail=[],cursor=-1,delay,recording=false,loadOwners=0;
  const view=()=>[...controls.target.toArray(),...camera.position.clone().sub(controls.target).toArray(),Number(!!scene.orthographic)];
  const close=()=>$('#sheet').close();
  const openTab=tab=>{
    document.body.classList.remove('collapsed');
    api.sidebar(mobile());
    $('#'+tab+'-tab').click();
  };
  const save=()=>{
    try{localStorage.setItem(key,JSON.stringify({...prefs,layer,custom:[...custom],trips:[...trips],bookmarks:api.bookmarks()}));return true;}
    catch{notice('Stockage local indisponible');}
  };
  const cloud=bookmarkSync(api,{save,settings:()=>prefs});
  function theme(){
    root.dataset.theme=prefs.theme;
    root.dataset.density=prefs['density-ui'];
    for(const k of ['base','ink','accent'])root.style.setProperty('--'+k,prefs[k]);
    for(const k of ['left','right'])root.style.setProperty('--'+k,prefs[k]+'px');
    $('#colors').hidden=prefs.theme!=='custom';
    prefs.locale=language(prefs.locale);
    $('#locale').value=$('#options-locale').value=prefs.locale;
    translate(prefs.locale);
  }
  function hostTheme(){
    if(!api.embedded || parent===window)return;
    try{
      const host=parent.document.documentElement;
      const themeName=host.dataset.theme;
      if(['star','light','dark','contrast','custom'].includes(themeName))$('#theme').value=prefs.theme=themeName;
      if(host.lang)prefs.locale=language(host.lang);
      for(const [k,v] of Object.entries({base:'--bg-base',accent:'--accent',ink:'--text-primary'})){
        const color=getComputedStyle(host).getPropertyValue(v).trim();
        if(/^#[a-f0-9]{6}$/i.test(color))$('#'+k).value=prefs[k]=color;
      }
      theme();
    }catch{ /* Standalone preferences remain available. */ }
  }
  const movement=movementTools(api,position=>travel([...position,...view().slice(3)]));
  function restore(){
    movement.clear();
    key=['dynmap-v2',location.pathname,config.world,isAdmin()?'admin':session.role,session.sync??session.profile??'local'].join('/');
    const stored=read(key);
    const oldKey=['dynmap-v2',location.pathname,config.world,session.role,session.profile].join('/');
    const legacy=session.sync?read(oldKey):{};
    const recover=$('#pin-import');
    recover.hidden=stored.importDone||!legacy.bookmarks?.length&&!legacy.trips?.length;
    recover.onclick=()=>{
      const pins=new Map(api.bookmarks().map(p=>[coordinateKey(p),p]));
      for(const pin of (legacy.bookmarks??[]).filter(validSector)){
        if(!pins.has(coordinateKey(pin)))pins.set(coordinateKey(pin),pin);
      }
      for(const [label,points] of readTrips(legacy.trips))if(!trips.has(label))trips.set(label,points);
      api.replaceBookmarks([...pins.values()]);
      drawTrip();
      prefs.importDone=true;save();recover.hidden=true;
    };
    prefs={theme:'dark','density-ui':'normal',locale:'fr',base:'#101823',ink:'#e2e8f0',accent:'#60b8ff',
      motion:!matchMedia('(prefers-reduced-motion: reduce)').matches,left:338,right:332,fold:mobile(),tab:'start',...stored};
    layer={...defaults,...prefs.layer};
    custom=new Map(Array.isArray(prefs.custom)?prefs.custom:[]);
    trips=readTrips(prefs.trips);
    history.reset();guidance.reset();transit.reset();
    saved=undefined;
    transportRange.clear();
    transportRange.setAutomatic(true);
    $('#auto-range').checked=true;
    $('#reach').value='';
    $('#sphere').checked=false;
    api.replaceBookmarks((prefs.bookmarks??[]).filter(validSector));
    cloud.reset();
    $('#automatic').hidden=isAdmin()||session.role!=='player';
    $('#transport').replaceChildren();
    route.length=0;marked.clear();owners.clear();loadOwners++;
    $('#groupby').value=$('#criteria').value='';
    $('#groupby [value=owner]').hidden=!isAdmin();
    query=matchQuery('');
    for(const input of all('#options input,#options select:not(#options-locale)'))input[input.type==='checkbox'?'checked':'value']=prefs[input.id];
    document.body.classList.toggle('collapsed',!!prefs.collapsed);
    if(mobile())prefs.fold=true;
    for(const k of Object.keys(options)){
      $('#check-'+k).parentNode.hidden=(['regions','outlines','labels','forecasts'].includes(k)&&!isAdmin()&&session.role!=='player');
    }
    theme();hostTheme();ribbon();presets();apply();drawTrip();
  }
  function presets(){
    const node=$('#preset');
    node.replaceChildren(new Option('Ajustements',''));
    for(const k of Object.keys(profiles))if(k!=='Administration'||isAdmin())node.add(new Option(k,k));
    for(const k of custom.keys())node.add(new Option(k,'*'+k));
    node.value=prefs.preset??'Standard';
    $('#drop-profile').disabled=!node.value.startsWith('*');
  }
  function apply(){
    for(const k of Object.keys(options))$('#check-'+k).checked=!!layer[k];
    for(const k of sliders)$('#'+k).value=layer[k];
    scene.showSight=!!layer.sight;
    $('#sight-info').hidden=!layer.sight;
    scene.drawDirty=true;
    scene.showModels=layer.models;
    scene.showGrid=layer.grid||layer.bounds;
    scene.sectorGrid=layer.grid;scene.boundaries=layer.bounds;
    scene.names=layer.names;
    scene.systemGroup.visible=layer.stars;
    scene.clusterScale=layer.cluster/100;
    scene.lodScale=layer.lod/100;
    scene.navigation.opacity=layer.opacity/100;
    scene.navigation.outline=layer.outlines;
    scene.navigation.route.visible=layer.trip;
    $('#predictions input').checked=layer.forecasts;
    container.style.setProperty('--icon',layer['icon-size']/100);
    container.classList.toggle('hide-names',!layer.labels);
    $('#grid-toggle').setAttribute('aria-pressed',scene.showGrid);
    $('#models-toggle').setAttribute('aria-pressed',scene.showModels);
    if(!layer.forecasts&&state.selected?.predicted){state.selected=null;$('#detail').hidden=true;}
    if(!layer.regions)$('#owner').value='';
    else if(!$('#owner').value)$('#owner').value='all';
    refreshOwners();
    if(state.ready)render();
    scene.drawDirty=true;
  }
  function pins(){
    const items=[];
    if(layer.pins)for(const p of api.bookmarks()){
      const node=button(p.label||'★',()=>goSector(p));
      node.className='pin';node.style.borderColor=p.color||'#ffae45';node.title=p.note||xyz(p);
      items.push({...p,node});
    }
    for(const star of scene.systems.values()){
      if(star.material.uniforms?.brightness){
        star.material.uniforms.brightness.value=layer.shine/100;
        star.children[0].material.opacity=layer.shine/100;
      }
      if(layer.stars&&layer.starNames){
        const s=star.userData.system;
        const node=document.createElement('span');
        node.className='pin sun-name';
        node.textContent=s.name&&s.name!=='default'?s.name:xyz(s);
        items.push({...star.position,node});
      }
    }
    scene.setPins(items);
  }
  function changeLayer(k,value){
    layer[k]=value;
    prefs.preset='';
    presets();apply();save();
  }
  for(const [k,title] of Object.entries(options)){
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='checkbox';input.id='check-'+k;
    input.onchange=()=>changeLayer(k,input.checked);
    label.append(input,title);$('#checks').append(label);
  }
  for(const k of sliders)$('#'+k).oninput=e=>changeLayer(k,Number(e.target.value));
  $('#preset').onchange=e=>{
    const v=e.target.value;
    if(!v)return;
    prefs.preset=v;
    layer={...defaults,...(v.startsWith('*')?custom.get(v.slice(1)):profiles[v])};
    presets();apply();save();
    if(v==='Cinématique'){$('#layers').close();immersive(true,true);}
  };
  $('#save-profile').onclick=()=>{
    const v=$('#profile-name').value.trim();
    if(!v)return $('#profile-name').focus();
    custom.set(v,{...layer});prefs.preset='*'+v;presets();save();$('#profile-name').value='';
  };
  $('#drop-profile').onclick=()=>{
    custom.delete($('#preset').value.slice(1));prefs.preset='';presets();save();
  };
  $('#locale').onchange=$('#options').onchange=({target})=>{
    if(target.id.endsWith('locale')){
      prefs.locale=target.value;
      theme();save();drawTrip();api.refreshLanguage();
      return;
    }
    prefs[target.id]=target.type==='checkbox'?target.checked:target.value;
    theme();save();
  };
  $('#preferences').onclick=()=>$('#options').showModal();
  $('#reset-layout').onclick=()=>{
    Object.assign(prefs,{left:338,right:332,collapsed:false,fold:mobile(),tab:'start'});
    document.body.classList.remove('collapsed');theme();ribbon();save();
  };
  for(const k of ['left','right']){
    const node=$('#split-'+k);
    node.onpointerdown=e=>{
      node.setPointerCapture(e.pointerId);
      node.onpointermove=event=>{
        prefs[k]=Math.max(260,Math.min(560,k==='left'?event.clientX:innerWidth-event.clientX));
        root.style.setProperty('--'+k,prefs[k]+'px');
      };
    };
    node.onlostpointercapture=()=>{node.onpointermove=null;save();};
  }
  $('#grip').onpointerdown=e=>{
    const grip=e.target,y=e.clientY;
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove=ev=>$('#detail').style.setProperty('--sheet-height',Math.min(85,Math.max(22,100*(1-ev.clientY/innerHeight)))+'dvh');
    grip.onlostpointercapture=ev=>{grip.onpointermove=null;if(ev.clientY-y>120)$('#close-detail').click();};
  };
  for(const k of ['toggle-sidebar','collapse'])$('#'+k).addEventListener('click',()=>{
    if(!mobile()){prefs.collapsed=document.body.classList.contains('collapsed');save();}
  });
  function immersive(on,cinema=false){
    document.body.classList.toggle('immersive',on);
    document.body.classList.toggle('cinematic',cinema);
    $('#exit-focus').hidden=!on;
    if(!on&&prefs.preset==='Cinématique'){
      prefs.preset='Standard';layer={...defaults};presets();apply();save();
    }
  }
  $('#exit-focus').onclick=()=>immersive(false);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!$('dialog[open]'))immersive(false);
  });
  function record(){
    clearTimeout(delay);
    if(!recording||following)return;
    const values=view();
    if(trail[cursor]?.every((x,i)=>Math.abs(values[i]-x)<1e-7))return;
    trail.splice(cursor+1);trail.push(values);
    if(trail.length>80)trail.shift();
    cursor=trail.length-1;
    historyButtons();
  }
  function historyButtons(){
    $('#prev').disabled=cursor<1;
    $('#next').disabled=cursor>=trail.length-1;
  }
  function cancel(){
    cancelAnimationFrame(frame);frame=null;
  }
  function stop(){
    following=null;controls.enablePan=true;
    $('#follow').textContent='Suivre';
    $('#follow').setAttribute('aria-pressed','false');
    $('#following').hidden=true;
  }
  function travel(values,remember=true){
    if(remember)record();
    stop();cancel();clearTimeout(delay);scene.pendingFocus=null;
    scene.settleControls();
    const before=view();
    const start=performance.now();
    const aim=controls.target.clone(),offset=aim.clone();
    const from=offset.clone().fromArray(before,3),to=offset.clone().fromArray(values,3);
    const d0=from.length(),d1=to.length();
    const turn=camera.quaternion.clone().setFromUnitVectors(from.normalize(),to.normalize());
    const spin=camera.quaternion.clone();
    const step=now=>{
      const t=prefs.motion?Math.min(1,(now-start)/380):1;
      const f=t*t*(3-2*t);
      const v=values.map((n,i)=>before[i]+(n-before[i])*f);
      aim.fromArray(v);offset.copy(from).applyQuaternion(spin.identity().slerp(turn,f)).multiplyScalar(d0*(d1/d0)**f);
      if(offset.lengthSq()>1e-14){
        controls.target.copy(aim);camera.position.copy(aim).add(offset);controls.update();
      }
      if(t<1){frame=requestAnimationFrame(step);return;}
      frame=null;scene.orthographic=!!values[6];scene.drawDirty=true;
      state.center=current();render();api.schedule();
      if(remember)record();else historyButtons();
    };
    frame=requestAnimationFrame(step);
  }
  function axis(i){
    const vector=[0,0,0];vector[i%3]=controls.getDistance()*(i<3?1:-1);
    travel([...controls.target.toArray(),...vector,1]);
  }
  ['+X','+Y','+Z','−X','−Y','−Z'].forEach((v,i)=>$('#cube').append(button(v,()=>axis(i))));
  $('#prev').onclick=()=>{if(cursor>0)travel(trail[--cursor],false);};
  $('#next').onclick=()=>{if(cursor<trail.length-1)travel(trail[++cursor],false);};
  controls.addEventListener('start',cancel);
  controls.addEventListener('change',()=>{
    if(!recording||frame||following)return;
    clearTimeout(delay);delay=setTimeout(record,350);
  });
  function ready(){
    recording=true;record();
    if(api.embedded&&parent!==window){
      const send=type=>parent.postMessage({type,world:config.world,pos:asArray(current())},location.origin);
      window.addEventListener('message',event=>{
        if(event.source!==parent||event.origin!==location.origin||!isAdmin())return;
        const data=event.data;
        if(data?.type==='admin:pick'){send('dynmap:sector');return;}
        if(data?.type!=='admin:view'||!adminView(data,config.world))return;
        scene.navigation.adminOverlay(data);
        scene.drawDirty=true;
        if(data.center===true){
          const offset=camera.position.clone().sub(controls.target).setLength(data.size===1?6:data.size*4);
          travel([...data.pos,...offset.toArray(),Number(!!scene.orthographic)]);
        }
      });
      send('dynmap:ready');
    }
    if(location.hash.startsWith('#view=')){
      const v=decodeView(location.hash.slice(6));
      if(v)travel(v);
    }
    if(layer.regions){$('#owner').value='all';refreshOwners();}
  }
  function share(){
    const field=document.createElement('input');
    field.readOnly=true;
    field.value=location.origin+location.pathname+'#view='+view().join(',');
    sheet('Partager la vue',field,button('Copier',async()=>{
      field.select();
      try{await navigator.clipboard.writeText(field.value);close();notice('Copié');}catch{field.focus();}
    },'copy'));
    field.select();
  }
  function locked(){
    const entity=state.selected;
    if(!entity||entity.lastSeen)return;
    if(following===entity.id){stop();return;}
    cancel();following=entity.id;controls.enablePan=false;
    $('#follow').textContent='Libérer';
    $('#follow').setAttribute('aria-pressed','true');
    $('#following').hidden=false;
    scene.setCenter(...entityPosition(entity,config.sectorSize));
    state.center=current();api.schedule();
  }
  $('#follow').onclick=locked;
  $('#following').onclick=stop;
  $('#bearing').onclick=()=>state.selected&&api.zoomZone(state.selected);
  const ruler=$('#physical-scale span');
  function readout(selector,value){
    const node=$(selector);
    if(node.textContent!==value)node.textContent=value;
  }
  function drawSight(cam,w,h){
    const distance=cam.position.distanceTo(controls.target);
    if(!w||!distance)return;
    const scale=viewScale(distance,config.sectorSize,w,h,cam.projectionMatrix.elements[5],cam.isOrthographicCamera);
    const pixels=scale.pixels.toFixed(2)+'px';
    if(ruler.style.width!==pixels)ruler.style.width=pixels;
    readout('#physical-scale small',scale.bar);
    readout('#foot-distance',scale.range);
    if(!layer.sight)return;
    readout('#sight-sector',xyz(current()));
    readout('#sight-distance',scale.range);
    readout('#sight-width',scale.span);
  }
  scene.afterDraw=(cam,w,h,marker)=>{
    const m=cam.matrixWorldInverse.elements;
    drawSight(cam,w,h);
    $('#cube').style.transform='matrix3d('+[m[0],-m[1],m[2],0,-m[4],m[5],-m[6],0,m[8],-m[9],m[10],0,0,0,0,1].join(',')+')';
    const b=$('#bearing');b.hidden=true;
    if(!marker?.visible){if(following)stop();return;}
    if(following===state.selected?.id){
      const target=marker.position.clone().add(marker.userData.modelCenter??marker.userData.icon.position);
      if(controls.target.distanceToSquared(target)>1e-14){
        const delta=target.clone().sub(controls.target);
        controls.target.copy(target);camera.position.add(delta);controls.update();
        state.center=current();api.schedule();
      }
    }
    const p=marker.position.clone().add(marker.userData.icon.position).project(cam);
    if(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=1)return;
    const sign=p.z>1&&!cam.isOrthographicCamera?-1:1;
    const angle=Math.atan2(-p.y*sign*h,p.x*sign*w);
    b.hidden=false;
    b.style.left=(w/2-18+Math.max(0,w/2-85)*Math.cos(angle))+'px';
    b.style.top=(h/2-18+Math.max(0,h/2-83)*Math.sin(angle))+'px';
    b.style.transform='rotate('+angle+'rad)';
  };
  function hidePreview(){
    preview?.abort();preview=null;
    $('#preview-stage').hidden=true;
  }
  new MutationObserver(()=>{if($('#detail').hidden)hidePreview();}).observe($('#detail'),{attributes:true,attributeFilter:['hidden']});
  $('#preview').onclick=async()=>{
    if(preview)return hidePreview();
    preview=new AbortController();
    const stage=$('#preview-stage'),signal=preview.signal;
    stage.hidden=false;stage.textContent='Chargement…';
    try{await inspectModel(scene,state.selected,stage,signal);}
    catch{if(!signal.aborted){hidePreview();notice('Aperçu indisponible');}}
  };
  function details(entity){
    const files=entity.file;
    if(files)owners.set(entity.id,files.owner);
    const list=$('#detail-content dl');
    if(!list)return;
    function add(label,value){
      const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=label;dd.dataset.user='';dd.textContent=value;list.append(dt,dd);
    }
    const dim=entity.dimensions;
    if(dim)add('Enveloppe (m)',[0,1,2].map(i=>Math.max(1,Math.abs(dim[i+3]-dim[i])*32)).join(' × '));
    if(files?.owner)add('Propriétaire',files.owner);
    if(Number.isFinite(files?.mass))add('Masse sauvegardée',Number(files.mass.toFixed(3)));
    const docking=$('#docking');docking.replaceChildren();
    if(!isAdmin())return;
    const byId=new Map(state.entities.map(e=>[e.id,e]));
    const seen=new Set();
    let top=entity;
    while(byId.has(top.dockedTo)&&!seen.has(top.id)){
      seen.add(top.id);top=byId.get(top.dockedTo);
    }
    seen.clear();
    const tree=(part,depth)=>{
      if(seen.has(part.id)||depth>32)return;
      seen.add(part.id);
      const b=button(name(part),()=>select(part),'link');
      b.style.paddingLeft=Math.min(depth*12,78)+'px';
      b.disabled=part.id===entity.id;docking.append(b);
      for(const e of state.entities)if(e.dockedTo===part.id)tree(e,depth+1);
    };
    tree(top,0);docking.hidden=seen.size<2;
  }
  function status(e){
    if(!e)return '';
    const live=e.stealth;
    const flag=v=>ui(v==null?'Inconnu':v?'Actif':'Inactif');
    const updated=e.live?state.lastSignal:state.capturedAt;
    return '<dt>Actualisation</dt><dd>'+(updated?new Date(updated).toLocaleString(root.lang):'—')+'</dd>'+
      (isAdmin()&&category(e)==='ship'?'<dt>Jam / Cloak</dt><dd>'+flag(live?.jam)+' / '+flag(live?.cloak)+(live?.inherited?ui(' · Arrimé'):'')+'</dd>':'');
  }

  function sync(){
    movement.sync();
    const e=state.selected;
    if(e?.id!==state.previewId){
      hidePreview();$('#docking').replaceChildren();state.previewId=e?.id;
    }
    if(following&&(following!==e?.id||e?.lastSeen))stop();
    $('#follow').disabled=!!e?.lastSeen;
    if(e?.lastSeen&&preview)hidePreview();
    $('#inspect-tools').hidden=!e;
    if(e)$('#preview').disabled=!scene.modelReference(e);
    $('#foot-position').textContent=$('#position').textContent;
    $('#system-pos').textContent='SYS '+xyz(systemOf(current()));

    $('#foot-status').textContent=$('#connection').textContent;
  }
  function compare(){
    const targets=contacts().filter(e=>marked.has(e.id));
    if(targets.length<2)return notice('Sélectionnez deux entités');
    const list=document.createElement('div');
    for(let i=0;i<targets.length;i++){
      const a=targets[i];
      for(const b of targets.slice(i+1)){
        const line=document.createElement('p');
        line.textContent=name(a)+' ↔ '+name(b)+' · '+separation(entityPosition(a,config.sectorSize),entityPosition(b,config.sectorSize));
        list.append(line);
      }
    }
    sheet('Distances',list,button('Cadrer',()=>{close();api.fitPoints(targets,0);},'fit'));
  }
  function separation(a,b){
    const d=Math.hypot(...a.map((n,i)=>n-b[i]))*config.sectorSize;
    return d<1000?d.toFixed(1)+' m':(d/1000).toFixed(3)+' km';
  }
  function measure(p){
    if(!measureStart){measureStart=p;notice('Départ enregistré');}
    else{sheet('Distance',separation(measureStart,p));measureStart=null;}
  }
  $('#measure').onclick=()=>measure(entityPosition(state.selected,config.sectorSize));
  $('#compare').onclick=compare;
  $('#clear-multiple').onclick=()=>{marked.clear();render();};
  function mark(e){
    if(marked.has(e.id))marked.delete(e.id);
    else if(marked.size<12)marked.add(e.id);
    else notice('12 maximum');
    render();
  }
  function counts(items){
    const totals={all:items.length};
    for(const e of items){
      const k=category(e);
      totals[k]=(totals[k]||0)+1;
    }
    for(const b of all('.chip'))b.dataset.total=totals[b.dataset.filter]||0;
    for(const id of marked)if(!items.some(e=>e.id===id))marked.delete(id);
    $('#multiple').hidden=!marked.size;
    $('#compare').textContent=ui('Comparer (')+marked.size+')';
    $('#compare').disabled=marked.size<2;
    sync();pins();guidance.update();
  }
  function group(e){
    switch($('#groupby').value){
      case 'type':return ui(typeName(e));
      case 'system':return xyz(systemOf(e));
      case 'owner':return owners.get(e.id)||'—';
      case 'faction':return e.faction==null?'—':ui(factionName(e.faction));
      default:return '';
    }
  }
  function matches(e){return query(e,owners.get(e.id));}
  async function indexOwners(){
    if(!isAdmin())return;
    const ticket=++loadOwners;
    const queue=state.entities.filter(e=>e.type!=='player'&&!owners.has(e.id));
    if(!queue.length)return;
    notice('Lecture des propriétaires…');
    async function worker(){
      while(ticket===loadOwners&&queue.length){
        const e=queue.shift();
        try{const item=await api.json('/api/entity/'+e.id);owners.set(e.id,item.file?.owner??'');}
        catch{ /* missing saves remain unclassified */ }
      }
    }
    await Promise.all([worker(),worker()]);
    if(ticket===loadOwners)render();
  }
  $('#groupby').onchange=()=>{
    render();
    if($('#groupby').value==='owner')indexOwners();
    else loadOwners++;
  };
  $('#criteria').oninput=e=>{
    query=matchQuery(e.target.value);
    $('#entity-list').scrollTop=0;render();
    if(/owner:/i.test(e.target.value))indexOwners();
  };
  function criteria(value){
    $('#criteria').value=value;$('#criteria').dispatchEvent(new Event('input'));
  }
  function nearest(kind){
    let best,d=Infinity;
    for(const item of kind==='station'?state.entities.filter(e=>category(e)==='station'):state.systems){
      const p=kind==='station'?entityPosition(item,config.sectorSize):asArray(item.stars?.[0]??sectorCenter(item));
      const next=Math.hypot(...p.map((v,i)=>v-controls.target.toArray()[i]));
      if(next<d){best=item;d=next;}
    }
    if(!best)return notice('Aucun résultat');
    if(kind==='station')select(best,true);else focusSystem(best);
  }
  function territory(){
    openTab('systems');
    if($('#territories').hidden)return notice('Connexion StarMade requise');
    if(!$('#owner').value){$('#owner').value='all';$('#owner').dispatchEvent(new Event('change'));}
  }
  function factions(){
    const factions=new Map();
    for(const s of state.systems)if(s.faction){
      if(!factions.has(s.faction))factions.set(s.faction,[]);
      factions.get(s.faction).push(s);
    }
    if(!factions.size)return territory();
    const box=document.createElement('div');
    for(const [id,systems] of factions){
      const title=systems[0].ownerName||factionName(id);
      box.append(button(title+' · '+systems.length,()=>{
        const list=document.createElement('div');
        const members=state.entities.filter(e=>e.faction===id);
        list.append(button('Entités · '+members.length,()=>{close();openTab('entities');$('#entities-tab').click();criteria('faction:'+id);}));
        list.append(button('Cadrer',()=>{close();$('#owner').value=id;$('#owner').dispatchEvent(new Event('change'));$('#fit-owner').click();}));
        for(const s of systems)list.append(button(xyz(s),()=>{close();focusSystem(s);}));
        sheet(title,list);
      }));
    }
    sheet('Factions',box);
  }
  function edit(p){
    const form=document.createElement('form');
    for(const [k,title] of [['label','Nom'],['folder','Dossier'],['color','Couleur'],['note','Annotation']]){
      const label=document.createElement('label'),input=document.createElement('input');
      input.name=k;input.maxLength=k==='note'?240:40;
      if(k==='color')input.type='color';
      input.value=p[k]||(k==='color'?'#ffae45':'');
      label.append(title,input);form.append(label);
    }
    const submit=button('Enregistrer',null,'save');
    form.append(submit);
    form.onsubmit=e=>{
      e.preventDefault();
      Object.assign(p,Object.fromEntries(new FormData(form)));
      close();drawTrip();
    };
    sheet(xyz(p),form);
  }
  function bookmarks(){
    const items=api.bookmarks();
    const nodes=all('#bookmarks .nav-row');
    const folders=new Map();
    nodes.forEach((node,i)=>{
      const p=items[i],folder=p.folder||'';
      if(!folders.has(folder)){
        const section=document.createElement('section');
        if(folder){const title=document.createElement('strong');title.textContent=folder;section.append(title);}
        folders.set(folder,section);
      }
      folders.get(folder).append(node);
      const core=node.querySelector('span');
      if(p.label)core.prepend(p.label+' · ');
      if(p.note)core.querySelector('small').textContent=p.note;
      node.querySelector('strong').style.color=p.color||'#ffae45';
      const b=button('',()=>edit(p),'settings');b.title='Modifier';b.setAttribute('aria-label','Modifier');
      node.append(b);
    });
    if(nodes.length)$('#bookmarks').replaceChildren(...folders.values());
    pins();save();cloud.changed();
  }
  const history=tripHistory();
  const transit=transitTools(api,{sheet,button,close,notice});
  const guidance=navigationTools(api,{sheet,close,name,button,notice,transit});
  let trips;
  function warnings(sectors){
    const gates=route.map((p,i)=>i).filter(i=>transit.warning(i));
    const indices=overRange(route,sectors).filter(i=>!gates.includes(i));
    const alert=$('#trip-alert');
    alert.hidden=!indices.length;
    alert.textContent=indices.length?ui('Hors de portée vers les étapes ')+indices.map(i=>i+1).join(', '):'';
    all('#route-list .nav-row').forEach((row,i)=>row.classList.toggle('over-range',indices.includes(i)));
    scene.navigation.warnLegs(indices,gates);
  }
  function checkTrip(){
    $('#trip-undo').disabled=!history.record(route);
    $('#trip-return').disabled=route.length<2;
    $('#trip-save').disabled=!route.length;
    $('#trip-open').disabled=!trips.size;
    range();
  }
  function replaceTrip(points){
    route.splice(0,route.length,...points);
    drawTrip();
  }
  $('#trip-undo').onclick=()=>replaceTrip(history.undo());
  $('#trip-return').onclick=()=>{route.reverse();drawTrip();};
  function storeTrips(next){
    const previous=trips;
    trips=next;
    if(!save()){trips=previous;return false;}
    $('#trip-open').disabled=!trips.size;
    return true;
  }
  $('#trip-save').onclick=()=>{
    const field=document.createElement('input');
    field.maxLength=40;
    field.required=true;
    field.placeholder=ui('Nom du trajet');
    field.setAttribute('aria-label',field.placeholder);
    const form=document.createElement('form');
    const submit=button('Enregistrer',null,'bookmark');
    field.oninput=()=>{
      submit.textContent=trips.has(field.value.trim())?ui('Remplacer'):'Enregistrer';
    };
    form.onsubmit=event=>{
      event.preventDefault();
      const label=field.value.trim();
      if(!label)return field.focus();
      const next=new Map(trips);
      next.set(label,route.map(({x,y,z})=>({x,y,z})));
      if(storeTrips(next)){close();notice(ui('Trajet enregistré'));}
    };
    form.append(field,submit);
    sheet(ui('Enregistrer le trajet'),form);
    field.focus();
  };
  $('#trip-open').onclick=()=>{
    const rows=[];
    for(const [label,points] of trips){
      const row=document.createElement('div');
      row.className='trip-choice';
      const load=button(label+' · '+points.length,()=>{close();replaceTrip(points);api.fitPoints(route,0);},'map');
      load.dataset.user='';
      load.title=xyz(points[0])+' → '+xyz(points.at(-1));
      const remove=button(ui('Supprimer'),()=>{
        const confirm=button(ui('Confirmer'),()=>{
          const next=new Map(trips);
          next.delete(label);
          if(storeTrips(next)){row.remove();if(!trips.size)close();}
        });
        remove.replaceWith(confirm);
      });
      row.append(load,remove);
      rows.push(row);
    }
    sheet(ui('Mes trajets'),...rows);
  };
  function range(){
    const km=Number($('#reach').value);
    const sectors=$('#reach').checkValidity()?km*1000/config.sectorSize:0;
    warnings(sectors);
    scene.range.visible=$('#sphere').checked&&sectors>0&&$('#reach').checkValidity();
    scene.range.scale.setScalar(sectors);
    scene.drawDirty=true;
    $('#plan-info').textContent=sectors>0&&$('#reach').checkValidity()?Number(sectors.toFixed(3)) +ui(' secteurs'):'';
    guidance.update();
    return sectors;
  }
  $('#reach').value='';
  $('#reach').placeholder='km';
  $('#sphere').onchange=range;
  $('#reach').oninput=()=>{$('#auto-range').checked=false;transportRange.setAutomatic(false);range();};
  $('#plan').onclick=()=>{
    if(transit.unavailable())return notice(ui('Réseau indisponible'));
    const result=$('#reach').checkValidity()&&transit.plan(range());
    if(!result||route.length<2){
      $('#plan-info').textContent=ui('Aucun trajet trouvé. Vérifiez la portée, les étapes et les zones à éviter.');
      return;
    }
    route.splice(0,route.length,...result);
    drawTrip();
    const gates=$('#route-list').querySelectorAll('.gate').length;
    $('#plan-info').textContent=(result.length-1-gates)+ui(' sauts · ')+(gates?gates+' FTL · ':'')+$('#reach').value+' km max';
  };
  let saved,pendingFlight=false;
  const transportRange=carrierRange(value=>{
    if($('#reach').value!==value){$('#reach').value=value;range();}
  },id=>{
    if(id===null)$('#transport').replaceChildren();
    guidance.carrier(id);
  });
  async function flight(){
    if(session.role!=='player'||isAdmin()||document.hidden||($('#nav-pane').hidden&&!guidance.running&&!$('#sphere').checked)||pendingFlight)return;
    pendingFlight=true;
    const out=$('#transport');
    const before=performance.now();
    try{
      const data=await api.json('/api/flight');
      if(!data)throw Error();
      if(isAdmin())return;
      const carrier=state.entities.find(e=>e.id===data.id&&category(e)==='ship');
      const age=Date.now()-data.at;
      if(!carrier||carrier.lastSeen||performance.now()-before>5000||age<0||age>=5000)throw Error();
      transportRange.receive(carrier.id,data.sectors==null?null:data.sectors*config.sectorSize/1000,age);
      const label=data.sectors==null?ui('Portée inconnue'):data.sectors+ui(' secteurs');
      out.replaceChildren(button(name(carrier)+' · '+label,()=>api.addStep(carrier),'cube'));
    }catch{
      if(isAdmin())return;
      transportRange.clear();
      out.textContent=ui('Portée à renseigner');
      if(saved===undefined)saved=await api.json('/api/saved-ship').catch(()=>null);
      const e=state.entities.find(e=>e.id===saved?.id);
      if(e)out.append(button(ui('Dernier transport enregistré · ')+name(e),()=>api.addStep(e),'cube'));
    }finally{pendingFlight=false;}
  }
  $('#auto-range').onchange=()=>{transportRange.setAutomatic($('#auto-range').checked);flight();};
  $('#nav-tab').addEventListener('click',flight);
  if(session.role==='player'){
    $('#automatic').hidden=false;
    setInterval(()=>{
      if(guidance.running||$('#sphere').checked)guidance.update();
      flight();
    },2500);
  }
  const guide=$('#instructions'),queryHelp=$('#manual-query'),topics=all('[data-chapter]');
  const normalize=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  function showChapter(id){
    for(const topic of topics){
      const active=topic.dataset.chapter===id;
      topic.setAttribute('aria-pressed',active);
      $('#manual-'+topic.dataset.chapter).hidden=!active;
    }
    $('#manual-empty').hidden=!!id;
    $('#manual-page').scrollTop=0;
  }
  function manual(id){
    queryHelp.value='';
    for(const topic of topics)topic.hidden=false;
    showChapter(id);
    guide.showModal();
    queryHelp.focus();
  }
  queryHelp.oninput=()=>{
    const term=normalize(queryHelp.value.trim());
    for(const topic of topics)topic.hidden=!normalize($('#manual-'+topic.dataset.chapter).textContent).includes(term);
    showChapter(topics.find(topic=>!topic.hidden)?.dataset.chapter);
  };
  for(const topic of topics)topic.onclick=()=>showChapter(topic.dataset.chapter);
  for(const action of all('.manual-action'))action.onclick=()=>{
    guide.close();
    const id=action.dataset.target;
    if(id==='toggle-sidebar')openTab('entities');
    else if(id==='search')$('#search').focus();
    else $('#'+id).click();
  };
  $('#help').onclick=()=>manual('start');
  document.addEventListener('keydown',event=>{
    if(event.key!=='F1')return;
    event.preventDefault();
    if(!$('dialog[open]'))manual('start');
  });
  function ribbon(){
    const commands={
      start:[['map','Explorateur',()=>openTab('entities')],['star','Systèmes',()=>openTab('systems')],['layers','Calques','layers'],['bookmark','Favoris',()=>openTab('nav')],['link','Partager',share]],
      travel:[['vector','Trajet',()=>openTab('nav')],['pin','Ajouter le centre','route-add'],['star','Station proche',()=>nearest('station')],['map','Système proche',()=>nearest('system')],['lock','Suivre',()=>state.selected?locked():notice('Sélectionnez une entité')]],
      display:[['layers','Calques','layers'],['cube','Face',()=>axis(2)],['cube','Dessus',()=>axis(1)],['cube','Profil',()=>axis(0)],['eye','Perspective',()=>travel([...view().slice(0,6),0])],['expand','Immersion',()=>immersive(true)]],
      politics:[['map','Influence',territory],['panels','Factions',factions],['layers','Calques','layers'],['fit','Cadrer',()=>{territory();$('#fit-owner').click();}]],
      help:[['map','Guide de DynMap',()=>manual('start')],['search','Rechercher',()=>manual('search')],['vector','Trajet',()=>manual('route')],['panels','Raccourcis',()=>manual('keys')],['settings','Dépannage',()=>manual('issues')]],
      tools:[['vector','Mesurer le centre',()=>measure(controls.target.toArray())],['select','Comparer',compare],['link','Partager',share],['settings','Préférences','preferences'],['map','Aide','help']]
    };
    if(session.role==='player'&&!isAdmin()){
      commands.travel.splice(1,0,['pin','Ma position',()=>{
        const me=state.entities.find(e=>e.type==='player');
        if(me)select(me,true);else notice('Position indisponible');
      }]);
    }
    $('#commands').hidden=prefs.fold;
    $('#fold').setAttribute('aria-expanded',!prefs.fold);
    for(const node of all('[data-tab]'))node.setAttribute('aria-pressed',node.dataset.tab===prefs.tab);
    $('#commands').replaceChildren(...commands[prefs.tab].map(([icon,label,action])=>button(label,()=>{
      if(typeof action==='function')action();
      else if(action==='layers')$('#layers').showModal();
      else $('#'+action).click();
      if(mobile()){prefs.fold=true;ribbon();}
    },icon)));
  }
  for(const node of all('[data-tab]'))node.onclick=()=>{
    prefs.fold=prefs.tab===node.dataset.tab&&!prefs.fold;
    prefs.tab=node.dataset.tab;ribbon();save();
  };
  $('#fold').onclick=()=>{prefs.fold=!prefs.fold;ribbon();save();};
  for(const [id,k] of [['grid-toggle','grid'],['models-toggle','models'],['predictions input','forecasts'],['owner','regions']]){
    $('#'+id).addEventListener(['owner','predictions input'].includes(id)?'change':'click',()=>{
      if(k==='grid')layer.bounds=layer.grid=scene.showGrid;
      if(k==='models')layer.models=scene.showModels;
      if(k==='forecasts')layer.forecasts=$('#predictions input').checked;
      if(k==='regions')layer.regions=!!$('#owner').value;
      prefs.preset='';presets();
      if(k==='grid')scene.boundaries=scene.sectorGrid=scene.showGrid;
      for(const field of Object.keys(options))$('#check-'+field).checked=!!layer[field];
      save();
    });
  }
  if(api.embedded&&parent!==window){
    document.body.classList.add('embedded');
    new MutationObserver(hostTheme).observe(parent.document.documentElement,{attributes:true,attributeFilter:['lang','data-theme','style']});
  }
  matchMedia('(max-width:760px)').addEventListener('change',()=>{
    if(mobile()){prefs.fold=true;ribbon();}
    else api.sidebar(false);
  });
  restore();
  return {network:transit.refresh,telemetry:guidance.update,checkTrip,ready,restore,record,cancel,stop,sync,counts,details,bookmarks,group,mark,marked,matches,status,criteria,
    allowed:e=>layer[category(e)],reveal:e=>{if(!layer[category(e)])changeLayer(category(e),true);},
    destinations:(q,privateOnly)=>localMatches(q,api.bookmarks(),trips,privateOnly?[]:state.systems),
    loadTrip:points=>{replaceTrip(points);api.fitPoints(route,0);openTab('nav');},
    search:q=>{
      if(q){
        openTab('entities');
        $('.chip[data-filter=all]').click();
      }
      criteria(q);
    },
    interrupt:()=>{cancel();stop();record();}};
}
