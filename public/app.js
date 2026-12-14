import { bindSearch,ui,icons,workbench,ownerColor,parseSector,routeMetrics,validSector,sectorCenter,GalaxyScene, entityPosition, category, coordinateKey, systemOf, factionName as factionLabel, typeName as typeLabel, summarizeSystem, needsMapWindow, mergeMapWindow } from './app.bundle.js';

const $ = selector => document.querySelector(selector);
const html = value => String(value ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const paths = {
  ...icons,
  search:'M17 17l5 5 M19 10.5A8.5 8.5 0 1 1 2 10.5a8.5 8.5 0 1 1 17 0',
  menu:'M3 5h18M3 12h18M3 19h18', collapse:'M14 5l-7 7 7 7M20 5v14',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3l-1 1v1m0 3v.1',
  home:'M2 12h5m10 0h5M12 2v5m0 10v5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  'zoom-in':'M4 12h16M12 4v16','zoom-out':'M4 12h16',
  'top-view':'M2 12l10-6 10 6-10 6zM2 16l10 6 10-6M12 2v8m-3-3 3 3 3-3',
  'grid-toggle':'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
  'models-toggle':'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10',
  fullscreen:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  mouse:'M5 9a7 7 0 0 1 14 0v6a7 7 0 0 1-14 0zM12 6v4'
};
for (const el of document.querySelectorAll('[data-art]')) {
  el.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[el.dataset.art]}"/></svg>`;
}
const state = { center: { x: 0, y: 0, z: 0 }, windowCenter: null, home: { x: 0, y: 0, z: 0 }, entities: [], predictions: [], sectors: [], systems: [], system: null, selected: null, filter: 'all', systemsListed: 40, ready: false };
let adminKey = '';
let session;
const isAdmin=()=>Boolean(adminKey || session.role==='admin');
const apiFetch = url => fetch('.'+url, {headers: adminKey ? {Authorization:'Bearer '+adminKey} : {}});
let desk,scene, config, mapTicket = 0, scheduleTimer, closeSearch;
const typeName=e=>ui(typeLabel(e));
const factionName=id=>ui(factionLabel(id));
const forecastNames=['Station','Champ d’astéroïdes','Planète','Secteur principal','Soleil','Trou noir','','Champ clairsemé','Étoile géante','Étoile double'];
function prediction(p){
  const {kind,subtype}=p;
  const type=[1,3,2,99,16,15,99,3,16,16][kind];
  const variant=kind===2?['Mars','Terre','Désert','Violette','Glace'][subtype]:kind===0?['Aléatoire','Vide','Pirate','Faction'][subtype]:null;
  const terrain=[1,2,7].includes(kind);
  const d=kind===2?4:14;
  return {...p,id:'p:'+coordinateKey(p)+':'+kind+':'+subtype,type,predicted:true,terrain,
    name:ui(forecastNames[kind])+(variant?' · '+ui(variant):''),dimensions:terrain?[-d,-d,-d,d,d,d]:null};
}
const nearCenter=(p,r)=>Math.max(Math.abs(p.x-state.center.x),Math.abs(p.y-state.center.y),Math.abs(p.z-state.center.z))<=r;
function contacts(){
  return $('#predictions input').checked?state.entities.concat(state.predictions):state.entities;
}
// Only the 3D layer has a density limit. Selecting any forecast pins its marker.
function showMarker(p){
  if(!p.predicted || p.id===state.selected?.id)return true;
  switch(category(p)){
    case 'asteroid':return nearCenter(p,state.filter==='asteroid'?10:3);
    case 'station':return nearCenter(p,state.filter==='station'?18:7);
    default:return state.filter!=='all'||nearCenter(p,16);
  }
}
const tr=(fr,en)=>document.documentElement.lang==='en'?en:fr;
const playerState=e=>e.live?tr('En ligne','Online'):tr('Position sauvegardée','Saved position');
const visible = entity => (state.filter!=='player'||$('#player-state').value==='all'||Boolean(entity.live)===($('#player-state').value==='live'))&&(state.filter === 'all' || category(entity) === state.filter) && (!desk||desk.matches(entity));

async function json(url) {
  const response = await apiFetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
function connection(ok, text) {
  $('#connection-dot').className = ok ? 'ready' : 'error'; $('#connection').textContent = text;$('#foot-status').textContent=text;
}
function position() {
  const target = scene.controls.target;
  const marked=bookmarks.some(b=>coordinateKey(b)===coordinateKey(currentSector()));
  $('#bookmark').textContent=marked?'★ Retirer le centre':'☆ Mémoriser le centre';
  $('#position').textContent = `X ${target.x.toFixed(1)} / Y ${target.y.toFixed(1)} / Z ${target.z.toFixed(1)}`;
  $('#system-view').disabled = !state.system;desk?.sync();
}
let previous;
function saveView() {
  desk?.interrupt();
  previous ??= { target: scene.controls.target.clone(), camera: scene.camera.position.clone(), center: {...state.center} };
  $('#backbar').hidden = false;
}
function resetView() {
  desk?.interrupt();
  previous = null;
  scene.pendingFocus = null;
  $('#backbar').hidden = true;
  $('#detail').hidden = true;
  state.selected = state.system = scene.selectedSystem = null;
}
function distance(entity) {
  const pos = entityPosition(entity, config.sectorSize);
  return Math.hypot(...scene.controls.target.toArray().map((v,i)=>pos[i]-v))*config.sectorSize;
}
function row(entity) {
  const d = distance(entity);
  return `<button class="entity-row ${entity.predicted?"predicted":""} ${category(entity)}" data-id="${html(entity.id)}"><i></i><span><strong>${html(entity.name || entity.uid || typeName(entity))}</strong><small>${entity.type==='player'?playerState(entity):entity.lastSeen?lastKnown(entity):entity.predicted?ui('Prévision'):html(typeName(entity))} · ${entity.x} / ${entity.y} / ${entity.z}</small></span><em>${d<1000 ? Math.round(d)+' m' : (d/1000).toFixed(1)+' km'}</em></button>`;
}
function showGroup(items) {
  state.system = state.selected = null;
  scene.setSelected(null);
  scene.selectedSystem = null;
  openDetail();
  $('#detail-content').innerHTML = `<span class="eyebrow">Sur la carte</span><h2>${items.length}${tr(' repères proches',' nearby markers')}</h2>` + items.sort((a,b)=>distance(a)-distance(b)).map(row).join('');
  position();
}
function sidebar(open) {
  $('#sidebar').classList.toggle('open',open);
  $('#toggle-sidebar').setAttribute('aria-expanded',String(open));
}
const listRows=new Map();
const lastKnown=e=>document.documentElement.lang==='en'?'Last known position':'Dernière position connue';
const displayName=e=>e.name||e.uid||typeName(e);
function paintRow(node){
  const {entity,d}=node.record;
  if(!node.firstChild)node.innerHTML='<i></i><span><strong></strong><small></small></span><em></em>';
  const set=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
  set(node.children[1].firstChild,displayName(entity));
  set(node.children[1].lastChild,(entity.type==='player'?playerState(entity):entity.lastSeen?lastKnown(entity):entity.predicted?ui('Prévision'):typeName(entity))+' · '+entity.x+' / '+entity.y+' / '+entity.z);
  set(node.lastChild,d<1000?Math.round(d)+' m':(d/1000).toFixed(1)+' km');
}
// Keep a stable, focusable row per forecast but only build its contents near the viewport.
const forecastRows=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(isIntersecting)paintRow(target);
    else target.replaceChildren();
  }
},{root:$('#entity-list'),rootMargin:'400px 0px'});

function renderList(items){
  const list=$('#entity-list'), near=$('#sort').value==='near';
  const rows=items.filter(visible).map(entity=>({entity,d:distance(entity),group:desk?.group(entity)||''}));
  rows.sort((a,b)=>a.group.localeCompare(b.group)||
    (near ? a.d-b.d : displayName(a.entity).localeCompare(displayName(b.entity))) ||
    String(a.entity.id).localeCompare(String(b.entity.id)));
  const confirmed=rows.filter(r=>!r.entity.predicted).length;
  $('#count').textContent=String(confirmed);
  $('#predicted-count').textContent=rows.length>confirmed?' + '+(rows.length-confirmed)+tr(' prévus',' predicted'):'';
  const oldTop=list.scrollTop,first=list.firstElementChild;
  const anchor=oldTop>0 && first?.offsetHeight ? list.children[Math.floor(oldTop/first.offsetHeight)] : null;
  const offset=anchor?.offsetTop;
  const keep=new Set(rows.map(r=>r.entity.id));
  for(const [id,node] of listRows)if(!keep.has(id)){forecastRows.unobserve(node);node.remove();listRows.delete(id);}
  if(!rows.length){
    list.innerHTML=state.filter==='player'&&!isAdmin()&&session.role!=='player'?'<p>Connectez-vous pour retrouver votre personnage.</p>':'<p>Aucune entité avec ce filtre.</p>';
    return;
  }
  list.querySelector('p')?.remove();
  let next=list.firstElementChild;
  let previousGroup;
  for(const {entity,d,group} of rows){
    let node=listRows.get(entity.id);
    if(!node){
      node=document.createElement('button');
      node.dataset.id=entity.id;
      if(entity.predicted){
        node.setAttribute('aria-label',displayName(entity)+tr(' · Prévision · ',' · Forecast · ')+entity.x+' / '+entity.y+' / '+entity.z);
        forecastRows.observe(node);
      }
      listRows.set(entity.id,node);
    }
    if(group&&group!==previousGroup)node.dataset.heading=group;else delete node.dataset.heading;
    previousGroup=group;
    const kind='entity-row '+category(entity)+(entity.live?' online':'')+(entity.lastSeen?' last-seen':'')+(desk?.marked.has(entity.id)?' marked':'')+(entity.predicted?' predicted':'')+(state.selected?.id===entity.id?' selected':'');
    if(node.className!==kind)node.className=kind;
    node.record={entity,d};
    if(!entity.predicted || node.firstChild)paintRow(node);
    if(node!==next)list.insertBefore(node,next);
    next=node.nextElementSibling;
  }
  if(anchor?.isConnected && oldTop>0)list.scrollTop=oldTop+anchor.offsetTop-offset;
}
function render() {
  updateActions();
  const items=contacts();
  renderList(items);
  const counts = new Map();
  for (const entity of state.entities) { const key = coordinateKey(systemOf(entity)); counts.set(key, (counts.get(key) ?? 0) + 1); }
  const inferred = [...new Map(state.entities.map(entity => { const system = systemOf(entity); return [coordinateKey(system), system]; })).values()];
  const systems = [...new Map([...inferred, ...state.systems].map(system => [coordinateKey(system), system])).values()];
  const currentSystem = systemOf(state.center);
  systems.sort((a, b) => Math.hypot(a.x - currentSystem.x, a.y - currentSystem.y, a.z - currentSystem.z) - Math.hypot(b.x - currentSystem.x, b.y - currentSystem.y, b.z - currentSystem.z));
  const filter=$('#owner').value;
  const listed=filter?systems.filter(matchesOwner):systems;
  $('#system-count').textContent=String(listed.length);
  $('#system-list').innerHTML = listed.slice(0, state.systemsListed).map(system => `<button class="system-row ${state.system && coordinateKey(system) === coordinateKey(state.system) ? 'selected' : ''}" data-system="${coordinateKey(system)}"><span>${system.x} / ${system.y} / ${system.z}${system.name && system.name !== 'default' ? ` · ${html(system.name)}` : ''}</span><small>${filter?html(ownerLabel(system)):counts.has(coordinateKey(system)) ? `${counts.get(coordinateKey(system))} ent.` : '↗'}</small></button>`).join('') || '<p class="empty">Aucun système enregistré.</p>';
  $('#more-systems').hidden = listed.length <= state.systemsListed;
  const markers=items.filter(showMarker);
  scene.setSystems(systems); scene.setData(markers, state.sectors, e=>visible(e)&&(!desk||desk.allowed(e))); scene.setSelected(state.selected);desk?.counts(items);
  position();
}
function openDetail() { updateActions(); $('#detail').hidden = false; $('#detail').scrollTop = 0; sidebar(false); }
function systemDetails() {
  if (!state.system) return;
  const system = state.systems.find(s=>coordinateKey(s)===coordinateKey(state.system))??state.system;
  const summary = summarizeSystem(system, state.entities, state.sectors);
  const plans=state.predictions.filter(p=>coordinateKey(systemOf(p))===coordinateKey(system));
  const predictedCount=kind=>plans.filter(p=>category(p)===kind).length;
  $('#detail-content').innerHTML = `<span class="eyebrow">SYSTÈME STELLAIRE</span><h2>${html(system.name || `${system.x} / ${system.y} / ${system.z}`)}</h2><span class="badge">16 × 16 × 16 secteurs</span><div class="stat-grid"><span><strong>${summary.count}</strong>Entités enregistrées</span><span><strong>${summary.sectors}</strong>Secteurs enregistrés</span><span><strong>${summary.counts.ship}</strong>Vaisseaux</span><span><strong>${summary.counts.station}</strong>Stations</span><span><strong>${summary.counts.planet}</strong>Planètes</span><span><strong>${summary.counts.asteroid}</strong>Astéroïdes</span><span><strong>${summary.counts.player}</strong>Joueurs</span></div><dl>${forecastNames[system.type]?`<dt>Astre central</dt><dd>${forecastNames[system.type]}${system.stars?.map(p=>'<br>'+p.x+' / '+p.y+' / '+p.z).join('')??''}</dd>`:''}<dt>Plage de secteurs</dt><dd>${['x', 'y', 'z'].map(axis => `${axis.toUpperCase()} ${system[axis] * 16} → ${system[axis] * 16 + 15}`).join('<br>')}</dd><dt>Factions présentes</dt><dd>${summary.factions.map(value => html(factionName(value))).join('<br>') || 'Aucune entité enregistrée'}</dd>${Number.isInteger(system.faction) ? `<dt>Faction propriétaire du système</dt><dd>${html(ownerLabel(system))}</dd>` : ''}</dl>${plans.length && $('#predictions input').checked?`<h3>Prévisions dans la zone</h3><p>${predictedCount('planet')}${tr(' planète(s) · ',' planets · ')}${predictedCount('station')} station(s) · ${predictedCount('asteroid')}${tr(' champ(s) d’astéroïdes',' asteroid fields')}</p>`:""}<p>Les compteurs portent sur les données enregistrées en base. Un secteur sans fiche peut être inexploré.</p><div class="source-note">Sélectionnez une entité dans la carte ou la liste pour l’inspecter.</div>`;
}
async function focusSystem(system) {
  saveView();
  state.system = system; state.selected = null;
  scene.focusSystem(system); state.center = Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, Math.round(scene.controls.target[axis])]));
  render(); openDetail(); systemDetails(); await ensureMap();
  if (!state.selected) systemDetails();
}
function zoomZone(entity) {
  saveView();
  state.selected = entity;
  state.system = systemOf(entity);
  scene.inspectSystem(state.system);
  scene.focusZone(entity);
  state.center = {x:entity.x,y:entity.y,z:entity.z};
  $('#detail').hidden = true;
  render();
  ensureMap();
}
function approach(entity) {
  saveView();
  if (scene.modelReference(entity)) scene.focusEntity(entity);
  else scene.focusZone(entity);
  state.center = { x: entity.x, y: entity.y, z: entity.z };
  position();
  ensureMap();
  $('#detail').hidden = true;
}
async function select(entity, focus = false) {
  if(!entity)return;
  entity=state.entities.find(item=>item.id===entity.id)??entity;
  desk?.reveal(entity);
  if(desk&&!desk.matches(entity))desk.criteria('');
  if(entity.type==='player')$('#player-state').value='all';
  if (!visible(entity)) $('.chip[data-filter="all"]').click();
  scene.pendingFocus = null;
  state.selected = entity; state.system = state.systems.find(system => coordinateKey(system) === coordinateKey(systemOf(entity))) ?? systemOf(entity);
  if (!entity.predicted && !state.entities.some(item => item.id === entity.id)) state.entities.push(entity);
  scene.inspectSystem(state.system);
  closeSearch(); render(); openDetail();
  if(entity.predicted){
    $('#detail-content').innerHTML=`<span class="eyebrow">SECTEUR PRÉVU</span><h2>${html(entity.name)}</h2><span class="badge">${entity.x} / ${entity.y} / ${entity.z}</span>
      <p>Le système prévoit ce contenu. Aucune entité enregistrée ne le confirme dans ce secteur.</p>
      ${entity.terrain?'<p>La simulation utilise la graine du monde. Les factions et les modifications en jeu peuvent changer le résultat.</p>':''}
      <button class="action primary" id="inspect">${entity.terrain?'Générer et voir en 3D':'Centrer la zone'}</button>
      <button class="action" id="entity-system">Cadrer le système</button>`;
    $('#inspect').onclick=()=>approach(entity);
    $('#entity-system').onclick=()=>focusSystem(state.system);
    if(focus)approach(entity);
    return;
  }
  $('#detail-content').innerHTML = `<span class="eyebrow">INSPECTION D’ENTITÉ</span><h2>${html(entity.name || entity.uid || typeName(entity))}</h2><span class="badge">${html(typeName(entity))}</span><p>Lecture des informations complémentaires…</p>`;
  if (focus) { approach(entity); openDetail(); }
  try {
    const detail = await json(`/api/entity/${entity.id}`); if (state.selected?.id !== entity.id) return;
    if(detail.type==='player'){
      $('#detail-content').innerHTML='<span class="eyebrow">Joueur</span><h2>'+html(detail.name)+'</h2><dl id="coordinates">'+coordinates(state.selected)+'</dl><button class="action" id="inspect">Cadrer le repère</button><button class="action" id="entity-system">Cadrer le système</button>';
      $('#inspect').onclick=()=>zoomZone(state.selected);
      $('#entity-system').onclick=()=>focusSystem(state.system);
      return;
    }
    if(detail.lastSeen){
      $('#detail-content').innerHTML='<span class="eyebrow">'+lastKnown(detail)+'</span><h2>'+html(displayName(detail))+'</h2><dl id="coordinates">'+coordinates(detail)+'</dl><button class="action" id="inspect">Cadrer le repère</button>';
      $('#inspect').onclick=()=>zoomZone(state.selected);
      return;
    }
    const file = detail.file;
    $('#detail-content').innerHTML = `<span class="eyebrow">INSPECTION D’ENTITÉ</span><h2>${html(detail.name || detail.uid || typeName(detail))}</h2><span class="badge">${html(typeName(detail))}</span><dl><div id="coordinates">${coordinates(detail)}</div>${isAdmin() && detail.uid ? `<dt>UID</dt><dd>${html(detail.uid)}</dd>` : ''}${file ? `<dt>Nom sauvegardé</dt><dd>${html(file.name)}</dd><dt>Créateur</dt><dd>${html(file.creator)}</dd><dt>Dernière modification</dt><dd>${html(file.lastModifier)}</dd><dt>Segments non vides</dt><dd>${html(file.nonEmptySegments)}</dd><dt>Sauvegarde du fichier</dt><dd>${html(new Date(file.savedAt).toLocaleString(document.documentElement.lang))}</dd>` : ''}</dl><button class="action primary" id="inspect">Voir en 3D</button><button class="action" id="entity-system">Cadrer le système de cette entité</button><div class="source-note">${!isAdmin() ? '' : file ? 'Informations complémentaires : fichier .ent décodé.' : 'Aucun fichier .ent lisible pour cette entité.'}<br></div>`;
    $('#coordinates').innerHTML=coordinates(state.selected);desk?.details(detail);
    $('#detail-content dl').before($('#inspect'));
    if (!scene.modelReference(entity) || (isAdmin() && !scene.catalog.revisions['entity:'+entity.uid])) {
      const plan = scene.modelReference(entity);
      $('#inspect').textContent = plan ? 'Voir en 3D' : 'Cadrer le repère';
      const note = document.createElement('p');
      note.className = 'availability';
      note.textContent = plan ? (plan.key.startsWith('blueprint:terrain:') ? 'Blocs générés par StarMade' : 'Plan référencé par la sauvegarde') : 'Aucune géométrie disponible pour le moment.';
      $('#inspect').before(note);
    }
    $('#inspect').onclick = () => approach(state.selected);
    $('#entity-system').addEventListener('click', () => focusSystem(state.system));
  } catch { if (state.selected?.id === entity.id) $('#detail-content').insertAdjacentHTML('beforeend', '<p>Informations complémentaires indisponibles. Nouvelle tentative en sélectionnant l’entité.</p>'); }
}
function coordinates(detail){
  if(detail.type==='player'){
    const source=detail.live?ui('Centre du secteur, position locale inconnue'):html(new Date(detail.savedAt).toLocaleString(document.documentElement.lang));
    return '<dt>'+playerState(detail)+'</dt><dd>'+source+'</dd><dt>Secteur</dt><dd>'+xyz(detail)+'</dd>'+
      (detail.local?'<dt>Position locale</dt><dd>'+detail.local.map(n=>n.toFixed(1)).join(' / ')+' m</dd>':'')+'<dt>Faction</dt><dd>'+html(factionName(detail.faction))+'</dd>';
  }
  if(detail.lastSeen)return '<dt>'+lastKnown(detail)+'</dt><dd>'+html(new Date(detail.lastSeen).toLocaleString(document.documentElement.lang))+'</dd><dt>Secteur</dt><dd>'+xyz(detail)+'</dd><dt>Position locale</dt><dd>'+detail.local.map(n=>n.toFixed(1)).join(' / ')+' m</dd>';
  return desk.status(detail)+`<dt>${ui('Secteur')} · ${detail.live?tr('direct','live'):tr('base actuelle','database')}</dt><dd>${detail.x} / ${detail.y} / ${detail.z}</dd><dt>${ui('Position locale')} · ${detail.live?tr('direct','live'):tr('base actuelle','database')}</dt><dd>${detail.local ? detail.local.map(value => value.toFixed(1)).join(' / ') + ' m' : 'Non disponible'}</dd><dt>Faction · ${detail.live?tr('direct','live'):tr('base actuelle','database')}</dt><dd>${html(factionName(detail.faction))}<br><small>${html(detail.faction)}</small></dd>`;
}
function syncSelection(){
  if(!state.selected)return;
  const prior=state.selected;
  state.selected=contacts().find(item=>item.id===state.selected.id)??null;
  if(!state.selected){$('#detail').hidden=true;return;}
  if(state.selected.predicted)return;
  if(prior.lastSeen!==state.selected.lastSeen){
    if(!$('#detail').hidden)void select(state.selected);
    $('#map-tooltip').hidden=true;
  }
  const system=systemOf(state.selected);
  state.system=state.systems.find(item=>coordinateKey(item)===coordinateKey(system))??system;
  if($('#coordinates'))$('#coordinates').innerHTML=coordinates(state.selected);
}
let snapshot, stale, trackingLabel='Dernier relevé';
async function track(){
  let revision='';
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  for(;;){
    if(document.hidden || !state.windowCenter){await pause(1000);continue;}
    try{
      const ticket=mapTicket;
      const params=new URLSearchParams({catalog:1,since:revision});
      const data=await json('/api/updates?'+params);
      if(ticket!==mapTicket){revision='';continue;}
      const reconnect=!state.telemetry||Date.now()-state.telemetry>=20000;
      state.telemetry=Date.now();
      revision=data.revision;
      trackingLabel=data.live?'Flux en direct':data.journal?'Journal DB':'Dernier relevé';
      if(!stale)connection(true,trackingLabel);
      if(data.snapshotAt!==snapshot){
        await Promise.all([loadMap(),refreshSystems(),refreshModels()]);
        continue;
      }
      if(!data.entities || JSON.stringify(data.entities)===JSON.stringify(state.entities)){if(reconnect)desk.telemetry();continue;}
      state.lastSignal=Date.now();state.entities=data.entities;
      syncSelection();
      render();
      statusText(data);
    }catch{
      state.telemetry=0;desk.telemetry();
      connection(false,'Reconnexion…');
      await pause(3000);
    }
  }
}
async function loadMap(center={...state.center},refresh=false) {
  const ticket = ++mapTicket;

  try {
    const params = new URLSearchParams({ ...center, radius: 48, forecasts: 1 });
    const data = await json(`/api/map?${params}`); if (ticket !== mapTicket) return;
    $('#predictions').hidden=!(isAdmin() || session.role==='player');
    if(refresh || !state.ready || snapshot!==data.snapshotAt){
      const catalog=await json('/api/entities');
      if(ticket!==mapTicket)return;
      state.capturedAt=data.snapshotAt??data.updatedAt;state.telemetry=state.lastSignal=Date.now();state.entities=catalog.entities;
    }
    state.predictions=(data.forecasts??[]).filter(p=>![4,5,8,9].includes(p.kind)).map(prediction);
    if(snapshot!==data.snapshotAt){
      state.sectors=[];
      closeSearch();
    }
    state.sectors = mergeMapWindow(state.sectors, data.sectors, center, coordinateKey, !data.truncated);
    state.windowCenter = center; state.ready = true;
    syncSelection();
    render();
    snapshot=data.snapshotAt;
    stale = data.databaseDegraded || Date.now() - Date.parse(data.verifiedAt ?? data.updatedAt) > config.databaseRefreshMs * 3;
    connection(!stale, stale ? 'Données conservées' : trackingLabel); $('#startup').hidden = true;
    statusText(data);
    $('#updated').textContent = new Date(data.snapshotAt ?? data.updatedAt).toLocaleString(document.documentElement.lang,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
    $('#updated').title = 'Date du dernier instantané de la base chargé';
    if (state.system && !state.selected) systemDetails();
  } catch {
    if (ticket !== mapTicket) return;
    connection(false, 'Données indisponibles');
    $('#status').textContent = state.ready ? 'Dernières données conservées · nouvelle tentative automatique' : 'Connexion indisponible · nouvelle tentative automatique';
    if (!state.ready) $('#startup').innerHTML = '<strong>Le monde est indisponible</strong><span>La carte réessaie automatiquement. Le serveur peut être en cours de démarrage.</span>';
  }
}
function statusText(data){
    $('#status').textContent = `${isAdmin() ? 'Admin · ' : session.role==='player' ? 'Exploration · ' : ''}${state.entities.length}${tr(' entités accessibles',' accessible entities')}${data.truncated ? tr(' · secteurs partiellement chargés',' · partial sector data') : ''}`;
    if (!isAdmin() && session.role==='unlinked') $('#status').textContent='Ce compte StarMade ne correspond pas à un joueur unique sur ce serveur.';
    if (!isAdmin() && session.role==='player' && !state.entities.length) $('#status').textContent='Aucune entité visible dans cette zone du brouillard de guerre.';
}
function ensureMap() { return needsMapWindow(state.center, state.windowCenter) ? loadMap() : Promise.resolve(); }
function schedule() { clearTimeout(scheduleTimer); scheduleTimer = setTimeout(ensureMap, 250); }
async function refreshSystems() {
  try { const data = await json('/api/systems'); state.systems = data.systems; refreshOwners(); render(); await desk.network(); }
  catch { /* The systems inferred from current entities remain navigable. */ }
}
async function refreshModels() {
  try {
    const catalog = await json('/api/models/available'); scene.setModelCatalog(catalog);
    $('#models-toggle').title = !isAdmin() ? catalog.ready+tr(' modèles 3D disponibles',' available 3D models') :
      tr(`Modèles 3D · ${catalog.ready} prêts, ${catalog.pending} en préparation, ${catalog.failed} en échec`,
         `3D models · ${catalog.ready} ready, ${catalog.pending} pending, ${catalog.failed} failed`);
  } catch { /* Icons keep entities visible throughout generator failures. */ }
}
function hover(data, event) {
  const tooltip = $('#map-tooltip');
  if (!data || !event) { tooltip.hidden = true; return; }
  const target = data.entity ?? data.system;
  tooltip.innerHTML = `${html(target.name || (data.entity ? target.uid || typeName(target) : `Système ${target.x} / ${target.y} / ${target.z}`))}<small>${data.entity ? html(typeName(target)) : ui(forecastNames[target.type]??'Système')} · ${target.x} / ${target.y} / ${target.z}${target.predicted ? tr(' · Prévision',' · Forecast') : data.entity ? ` · ${html(factionName(target.faction))}` : ''}</small>`;
  if(target.lastSeen)tooltip.innerHTML+='<small>'+lastKnown(target)+' · '+html(new Date(target.lastSeen).toLocaleString(document.documentElement.lang))+'</small>';
  const rect = $('.map-area').getBoundingClientRect(); tooltip.hidden = false;
  const ring=event.target.closest('.contact-ring');
  if(ring){
    const box=ring.getBoundingClientRect();
    const above=box.top-rect.top-tooltip.offsetHeight-8;
    tooltip.style.top=(above>0?above:Math.min(rect.height-tooltip.offsetHeight-8,box.bottom-rect.top+8))+'px';
    tooltip.style.left=Math.max(8,Math.min(rect.width-tooltip.offsetWidth-8,box.left-rect.left+(box.width-tooltip.offsetWidth)/2))+'px';
    return;
  }
  tooltip.style.left = `${Math.max(8, Math.min(event.clientX - rect.left + 15, rect.width - tooltip.offsetWidth - 10))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(event.clientY - rect.top + 15, rect.height - tooltip.offsetHeight - 10))}px`;
}
const axes=['x','y','z'];
const xyz=p=>axes.map(k=>p[k]).join(' / ');
const point=p=>Object.fromEntries(axes.map(k=>[k,Math.round(p[k])]));
const currentSector=()=>point(scene.controls.target);
const km=m=>new Intl.NumberFormat(document.documentElement.lang,{maximumFractionDigits:1}).format(m/1000)+' km';
const route=[];
let bookmarks=[],navPoint;
const ownerLabel=s=>s.faction===0?'Sans revendication':s.ownerName||factionName(s.faction);
function matchesOwner(s){
  const filter=$('#owner').value;
  return Number.isInteger(s.faction)&&(filter==='all'?s.faction!==0:String(s.faction)===filter);
}
function fitPoints(points,padding){
  if(!points.length)return;
  const bounds=axes.map(k=>[Math.min(...points.map(p=>p[k])),Math.max(...points.map(p=>p[k]))]);
  goSector(Object.fromEntries(axes.map((k,i)=>[k,Math.round((bounds[i][0]+bounds[i][1])/2)])));
  // Fit the points in camera space, including the depth of each one.
  const camera=scene.camera,forward=camera.position.clone().sub(scene.controls.target).normalize();
  const right=forward.clone().set(1,0,0).applyQuaternion(camera.quaternion);
  const up=forward.clone().set(0,1,0).applyQuaternion(camera.quaternion);
  const vertical=Math.tan(camera.fov*Math.PI/360);
  const margin=padding/2;
  let distance=8;
  for(const p of points){
    const delta=forward.clone().set(p.x,p.y,p.z).sub(scene.controls.target);
    const height=Math.max(Math.abs(delta.dot(up))+margin,(Math.abs(delta.dot(right))+margin)/camera.aspect);
    distance=Math.max(distance,delta.dot(forward)+margin+height*1.22/vertical);
  }
  scene.zoom(distance/camera.position.distanceTo(scene.controls.target));
}
function refreshOwners(){
  const owners=new Map();
  for(const s of state.systems){
    if(!Number.isInteger(s.faction))continue;
    if(!owners.has(s.faction))owners.set(s.faction,{name:ownerLabel(s),count:0});
    owners.get(s.faction).count++;
  }
  const select=$('#owner'), old=select.value;
  $('#territories').hidden=!owners.size;
  select.replaceChildren(new Option('Masqués',''),new Option('Toutes les factions','all'));
  for(const [id,{name}] of owners)select.add(new Option(name,String(id)));
  select.value=old;
  if(select.selectedIndex<0)select.value='';
  const filter=select.value;
  $('#fit-owner').hidden=!filter;
  $('#legend').replaceChildren();
  if(filter)for(const [id,{name,count}] of owners){
    if(filter==='all'?id===0:String(id)!==filter)continue;
    const button=document.createElement('button');
    button.style.setProperty('--owner',ownerColor(id));
    button.textContent=name+' · '+count;
    button.onclick=()=>{select.value=filter==='all'?String(id):'all';refreshOwners();render();};
    $('#legend').append(button);
  }
  const exact=$('#exact').checked;
  $('#limits').hidden=!filter;
  $('#density').hidden=!filter||exact;
  scene.navigation.showOwners(state.systems,filter,exact,owners);
  scene.drawDirty=true;
}
function goSector(p){
  saveView();
  scene.pendingFocus=null;
  state.selected=state.system=scene.selectedSystem=null;
  $('#detail').hidden=true;
  state.center=point(p);
  for(const k of axes)$('#'+k).value=p[k];
  scene.setCenter(p.x,p.y,p.z);
  scene.zoom(16/scene.camera.position.distanceTo(scene.controls.target));
  sidebar(false);render();schedule();
}
function updateActions(){
  const sys=state.system;
  navPoint=state.selected?point(state.selected):sys?point(sys.stars?.[0]??sectorCenter(sys)):null;
  $('#nav-actions').hidden=!validSector(navPoint);
  if(!validSector(navPoint))return;
  $('#nav-address').textContent=ui('Secteur')+' '+xyz(navPoint);
  $('#save-step').textContent=bookmarks.some(b=>coordinateKey(b)===coordinateKey(navPoint))?'★ Retirer':'☆ Favori';
  $('#add-step').disabled=route.length>=64 || Boolean(route.length && coordinateKey(route.at(-1))===coordinateKey(navPoint));
}
function drawTrip(){
  const {legs,total}=routeMetrics(route,config.sectorSize);
  const en=document.documentElement.lang==='en';
  const title=route.length===1?(en?'Start · ':'Départ · ')+xyz(route[0]):route.length+(en?' stops · ':' étapes · ')+km(total);
  $('#route-summary').hidden=!route.length;
  $('#route-summary').textContent='↗ '+title;
  $('#route-clear').disabled=$('#route-fit').disabled=!route.length;
  $('#route-add').disabled=route.length>=64;
  $('#route-info').textContent=!route.length?'Ajoutez le départ depuis la carte ou une fiche.':route.length===1?'Choisissez la prochaine étape.':title+(en?' straight-line distance':' à vol d’oiseau');
  const list=(points,trip)=>points.map((p,i)=>`<div class="nav-row">
    <button data-go="${i}"><strong>${trip?i+1:'★'}</strong><span>${xyz(p)}<small>${trip?(i?'+'+km(legs[i]):'Départ'):'Cadrer le secteur'}</small></span></button>
    ${trip?(i?`<button data-up="${i}" aria-label="${en?'Move up stop':'Monter l’étape'} ${i+1}">↑</button>`:''):`<button data-add="${i}" aria-label="Ajouter au trajet">＋</button>`}
    <button data-drop="${i}" aria-label="${en?'Remove':'Retirer'} ${xyz(p)}">×</button></div>`).join('');
  $('#route-list').innerHTML=list(route,true);
  $('#bookmarks').innerHTML=list(bookmarks,false)||'<small>Aucun secteur mémorisé sur ce profil.</small>';
  desk?.bookmarks();scene.navigation.setRoute(route);desk?.checkTrip();scene.drawDirty=true;position();
  updateActions();
}
function addStep(p){
  if(!validSector(p)||route.length>=64||route.length&&coordinateKey(route.at(-1))===coordinateKey(p))return;
  route.push(point(p));drawTrip();$('#nav-tab').click();
}
function toggleBookmark(p){
  if(!validSector(p))return;
  const index=bookmarks.findIndex(b=>coordinateKey(b)===coordinateKey(p));
  if(index<0)bookmarks.unshift(point(p));else bookmarks.splice(index,1);

  drawTrip();
}
function bindNavigation(){

  $('#exact').onchange=refreshOwners;
  $('#owner').onchange=()=>{refreshOwners();render();};
  $('#route-summary').onclick=()=>{
    document.body.classList.remove('collapsed');
    sidebar(matchMedia('(max-width:760px)').matches);
    $('#nav-tab').click();
  };
  $('#route-add').onclick=()=>addStep(currentSector());
  $('#bookmark').onclick=()=>toggleBookmark(currentSector());
  $('#add-step').onclick=()=>addStep(navPoint);
  $('#save-step').onclick=()=>toggleBookmark(navPoint);
  $('#copy-step').onclick=async()=>{
    const text=xyz(navPoint);
    try{await navigator.clipboard.writeText(text);$('#copy-step').textContent='Copié';}
    catch{$('#nav-address').textContent=text;}
    setTimeout(()=>$('#copy-step').textContent='Copier XYZ',1500);
  };
  $('#route-clear').onclick=()=>{route.length=0;drawTrip();};
  $('#route-fit').onclick=()=>fitPoints(route,0);
  $('#fit-owner').onclick=()=>fitPoints(state.systems.filter(matchesOwner).map(sectorCenter),16);
  for(const [selector,points] of [['#route-list',route],['#bookmarks',bookmarks]]){
    $(selector).onclick=event=>{
      const button=event.target.closest('button');
      if(!button)return;
      const {go,up,drop,add}=button.dataset;
      if(go!==undefined)return goSector(points[go]);
      if(add!==undefined)return addStep(points[add]);
      if(points===bookmarks){if(drop!==undefined)toggleBookmark(points[drop]);return;}
      if(up!==undefined)points.splice(up-1,0,...points.splice(up,1));
      else points.splice(drop,1);
      drawTrip();
    };
  }
  drawTrip();
}

function bind() {
  bindNavigation();
  $('#predictions input').onchange=()=>{
    if(state.selected?.predicted)resetView();
    render();
    if(state.system && !state.selected)systemDetails();
  };
  $('#admin').hidden=location.pathname==='/dynmap/';
  const connected=session.role!=='guest';
  const registry=$('#registry'), password=$('#game-password'), error=$('#game-error');
  registry.disabled=!session.enabled || !window.isSecureContext;
  if(registry.disabled)$('#registry-note').textContent='Connexion StarMade indisponible sur cette adresse.';
  $('#game-login').onsubmit=async event=>{
    event.preventDefault();
    if(registry.disabled)return;
    registry.disabled=true;
    error.textContent='Connexion en cours…';
    const body=JSON.stringify({username:$('#game-user').value,password:password.value});
    password.value='';
    const response=await fetch('./auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body,redirect:'error'}).catch(()=>null);
    if(response?.status===204){location.reload();return;}
    registry.disabled=false;
    error.textContent=({400:'Vérifiez les deux champs.',401:'Identifiant ou mot de passe incorrect.',429:'Trop de tentatives. Réessayez dans une minute.'})[response?.status]??'Connexion au registre indisponible. Réessayez plus tard.';
  };
  if (connected) {
    $('#admin').textContent='Déconnexion';
    $('#admin').setAttribute('aria-pressed','true');
    if (isAdmin()) $('#search').placeholder='Nom, UID, système ou X Y Z…';
  }
  $('#admin').onclick = async () => {
    if (connected) {
      await fetch('./auth/logout',{method:'POST'});
      location.reload();
      return;
    }
    if (adminKey) {
      adminKey = '';
      location.reload();
      return;
    }
    $('#access').showModal();
  };
  $('#access .close').onclick = () => $('#access').close();
  $('#access').onclose = () => { password.value=''; error.textContent=''; $('#key').value = ''; $('#auth-error').textContent = ''; };
  $('#login').onsubmit = async event => {
    event.preventDefault();
    const key = $('#key').value.trim();
    const response = await fetch('./api/admin', {headers:{Authorization:'Bearer '+key}}).catch(()=>null);
    if (!response?.ok) {
      $('#auth-error').textContent = response ? 'Clé refusée' : 'Connexion indisponible';
      return;
    }
    if (!$('#access').open) return;
    closeSearch();$('#search').value='';adminKey = key;desk.restore();
    $('#search').placeholder = ui('Nom, UID, système ou X Y Z…');
    $('#access').close();
    $('#admin').textContent = 'Quitter';
    $('#admin').setAttribute('aria-pressed','true');
    $('#admin').title = 'Quitter le mode administrateur';
    await Promise.all([refreshModels(),refreshSystems()]);
    await loadMap(state.windowCenter??{...state.center},true);
  };
  $('#sort').onchange = ()=>{ $('#entity-list').scrollTop=0; render(); };
  $('#help').onclick = () => $('#instructions').showModal();
  $('#back').onclick = () => {
    desk.interrupt();
    scene.settleControls();
    scene.controls.target.copy(previous.target);
    scene.camera.position.copy(previous.camera);
    state.center = previous.center;
    resetView();
    scene.controls.update();
    render(); schedule();
  };
  $('#collapse').onclick = () => {
    sidebar(false);
    if (!matchMedia('(max-width: 760px)').matches) document.body.classList.add('collapsed');
  };
  $('#toggle-sidebar').onclick = () => {
    if (matchMedia('(max-width: 760px)').matches) sidebar(!$('#sidebar').classList.contains('open'));
    else document.body.classList.toggle('collapsed');
  };
  for (const name of ['entities','systems','nav']) {
    $('#' + name + '-tab').onclick = () => {
      for (const pane of ['entities','systems','nav']) {
        $('#' + pane + '-pane').hidden = pane !== name;
        $('#' + pane + '-tab').setAttribute('aria-pressed',String(name === pane));
      }
    };
  }
  $('#detail-content').onclick = event => {
    const item = event.target.closest('[data-id]');
    if (item) select(contacts().find(e=>e.id===item.dataset.id));
  };
  document.addEventListener('keydown', event => {
    if ($('dialog[open]') || event.target.matches('input,select') || $('#access').open || $('#instructions').open || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '/') { event.preventDefault(); $('#search').focus();$('#search').select(); }
    if (event.key.toLowerCase() === 't') $('#route-summary').click();
    if (event.key.toLowerCase() === 'o') $('#home').click();
  });
  $('#coordinate-form').addEventListener('submit', event => {
    event.preventDefault(); const values = ['x', 'y', 'z'].map(axis => Number($(`#${axis}`).value));
    if (!values.every(value => Number.isSafeInteger(value) && Math.abs(value) <= 1000000)) return;
    state.center = Object.fromEntries(['x', 'y', 'z'].map((axis, index) => [axis, values[index]]));
    resetView(); scene.setCenter(...values); scene.zoom(30 / scene.camera.position.distanceTo(scene.controls.target)); $('#detail').hidden = true; render(); schedule(); sidebar(false);
  });
  $('#home').addEventListener('click', () => {
    state.center = { ...state.home }; resetView();
    scene.setCenter(state.home.x, state.home.y, state.home.z); scene.showGalaxy(); $('#detail').hidden = true; render(); schedule();
    for (const axis of ['x', 'y', 'z']) $(`#${axis}`).value = state.home[axis];
  });
  $('#galaxy-view').addEventListener('click', () => { resetView(); scene.showGalaxy(); $('#detail').hidden = true; render(); });
  $('#system-view').addEventListener('click', () => { if (state.system) focusSystem(state.system); });
  $('#close-detail').addEventListener('click', () => { $('#detail').hidden = true; });
  $('#entity-list').addEventListener('dblclick',event=>{const e=event.target.closest('[data-id]')?.record.entity;if(e)zoomZone(e);});
  $('#entity-list').addEventListener('click', event => { const row = event.target.closest('[data-id]'); if(!row)return;
    const e=row.record.entity;
    if(event.ctrlKey||event.metaKey||event.shiftKey||$('#multi-mode').checked)desk.mark(e);else select(e); });
  $('#system-list').addEventListener('click', event => {
    const row = event.target.closest('[data-system]'); if (!row) return;
    const [x, y, z] = row.dataset.system.split(':').map(Number);
    focusSystem(state.systems.find(system => coordinateKey(system) === row.dataset.system) ?? { x, y, z });
  });

  $('#player-state').onchange=render;
  $('#more-systems').addEventListener('click', () => { state.systemsListed += 40; render(); });
  document.querySelectorAll('.chip').forEach(button => button.addEventListener('click', () => {
    $('#entity-list').scrollTop=0;
    state.filter = button.dataset.filter;
    $('#player-state').hidden=state.filter!=='player';
    $('#player-state').value='all';
    if (state.selected && !visible(state.selected)) {
      state.selected = null;
      state.system = null;
      scene.selectedSystem = null;
      $('#detail').hidden = true;
    }
    document.querySelectorAll('.chip').forEach(chip => { const active = chip === button; chip.classList.toggle('active', active); chip.setAttribute('aria-pressed', String(active)); });
    render();
  }));
  $('#zoom-in').addEventListener('click', () => { scene.zoom(0.75); position(); });
  $('#zoom-out').addEventListener('click', () => { scene.zoom(1.35); position(); });
  $('#top-view').addEventListener('click', () => { const distance = scene.camera.position.distanceTo(scene.controls.target); scene.camera.position.copy(scene.controls.target).add({ x: 0, y: distance, z: 0.001 }); scene.controls.update(); });
  for (const [id, property] of [['grid-toggle', 'showGrid'], ['models-toggle', 'showModels']]) {
    $(`#${id}`).addEventListener('click', () => { scene[property] = !scene[property]; $(`#${id}`).setAttribute('aria-pressed', String(scene[property])); });
  }
  $('#fullscreen').addEventListener('click', async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { $('#status').textContent = 'Plein écran indisponible dans ce navigateur'; }
  });

  document.addEventListener('keydown', event => { if (event.key === 'Escape'&&!$('dialog[open]')) { $('#detail').hidden = true; sidebar(false); } });
  closeSearch=bindSearch({
    local:(q,privateOnly)=>desk.destinations(q,privateOnly),
    filter:q=>desk.search(q),
    lookup:q=>json('/api/search?q='+encodeURIComponent(q)),
    goSector,focusSystem,select,loadTrip:points=>desk.loadTrip(points),
    describe:e=>({title:displayName(e),kind:e.type==='player'?playerState(e):e.lastSeen?lastKnown(e):typeName(e)})
  });
}

try {
  session = await json('/api/session');
  config = await json('/api/config');
  for(const key of Object.keys(config.assets))config.assets[key]='.'+config.assets[key];
  document.title = config.title; $('#world-name').textContent = config.world.toUpperCase();
  scene = new GalaxyScene($('#map'), config, {
    onSelect: e=>{select(e);listRows.get(e.id)?.scrollIntoView({block:"nearest"});}, onZoom: zoomZone, fetchModel: apiFetch, onGroup: showGroup, onSystemSelect: focusSystem,
    onMove: target => {
      position(); const next = Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, Math.max(-1000000, Math.min(1000000, Math.round(target[axis])))]));
      if (coordinateKey(next) !== coordinateKey(state.center)) { state.center = next; render(); schedule(); }
    },
    onHover: hover,
    onRender: stats => {
      if (stats.contextLost === true) { $('#startup').hidden = false; $('#startup').innerHTML = '<strong>Le rendu 3D a été interrompu</strong><span>Restauration du contexte graphique…</span>'; }
      else if (stats.contextLost === false) $('#startup').hidden = state.ready;
      else { const forecast=state.selected?.terrain?({loading:'Génération 3D…',empty:'Champ vide',error:'Terrain indisponible'}[$('#map').dataset.terrain]??''):'';
        $('#model-status').textContent = ui(forecast); }
    }
  });
  bind();
  function refreshLanguage(){
    closeSearch();
    state.predictions=state.predictions.map(prediction);
    const selected=state.selected;
    render();
    if(!$('#detail').hidden){
      if(selected)void select(contacts().find(e=>e.id===selected.id));
      else if(state.system)systemDetails();
    }
  }
  desk=workbench({refreshLanguage,scene,state,session,config,isAdmin,render,select,zoomZone,goSector,focusSystem,contacts,drawTrip,route,current:currentSector,refreshOwners,
    sidebar,fitPoints,schedule,addStep,json,bookmarks:()=>bookmarks,replaceBookmarks:items=>bookmarks.splice(0,bookmarks.length,...items),embedded:location.pathname==='/dynmap/'});
  drawTrip();
  scene.controls.addEventListener('change', position);
  try { state.home = await json('/api/home'); state.center = { ...state.home }; scene.setCenter(state.home.x, state.home.y, state.home.z); for (const axis of ['x', 'y', 'z']) $(`#${axis}`).value = state.home[axis]; }
  catch { /* A zero origin allows retrying the map independently of the home endpoint. */ }
  await Promise.all([loadMap(), refreshSystems(), refreshModels()]);
  desk.ready();void track();
  setInterval(async () => {
    try {
      if(!adminKey){const next=await json('/api/session');if(next.role!==session.role||next.profile!==session.profile||next.sync!==session.sync)return location.reload();}
    } catch { connection(false,'Session indisponible'); return; }
    loadMap(needsMapWindow(state.center,state.windowCenter)?{...state.center}:state.windowCenter,true); refreshSystems(); refreshModels();
  }, config.refreshMs);
} catch {
  connection(false, 'Carte indisponible'); $('#startup').innerHTML = '<strong>La carte 3D ne peut pas démarrer</strong><span>Vérifiez la connexion et la prise en charge de WebGL, puis rechargez la page.</span>';
}
