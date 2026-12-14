import {transitAt} from '../src/transit.js';
import {guide,nearby} from '../src/guidance.js';
import {entityPosition} from '../src/map-view.js';
import {ui} from './languages.js';

const $=s=>document.querySelector(s);
const xyz=p=>[p.x,p.y,p.z].join(' / ');
const activePlayer=api=>api.session.role==='player'&&!api.isAdmin();
const text=(fr,en)=>document.documentElement.lang==='en'?en:fr;

export function navigationTools(api,{sheet,close,name,button,notice,transit}){
  const {scene,state,config,route}=api;
  const size=config.sectorSize;
  const km=d=>Number((d*size/1000).toFixed(2))+' km';
  const position=()=>activePlayer(api)&&Date.now()-state.telemetry<20000&&
    state.entities.find(item=>item.type==='player'&&item.live);
  let index=null,routeKey,carrierId,next,arrived=false;
  const toggle=$('#guide-toggle'),step=$('#guide-step'),summary=$('#route-summary');
  const source=$('#range-source');
  function reset(){
    index=null;
    carrierId=null;arrived=false;
    source.value='auto';
    toggle.hidden=!activePlayer(api);
    $('#near-origin').value='camera';
    $('#near-origin option[value=player]').disabled=!activePlayer(api);
    $('#near-type').value='station';
  }
  function update(){
    const me=position();
    const carrier=carrierId&&state.entities.find(e=>e.id===carrierId&&!e.lastSeen);
    const origin=source.value==='auto'?(carrier||me):source.value==='selection'?state.selected:null;
    const valid=origin&&!origin.lastSeen&&!origin.predicted;
    scene.rangeOrigin=valid?scene.controls.target.clone().fromArray(entityPosition(origin,size)):null;
    $('#sphere-origin').textContent=!$('#sphere').checked?'':valid?name(origin):ui('Centre de la vue');
    scene.drawDirty=true;
    const key=JSON.stringify(route);
    if(key!==routeKey){index=null;arrived=false;routeKey=key;}
    if(arrived){summary.textContent='✓ '+ui('Destination atteinte');return;}
    const running=index!==null;
    toggle.disabled=!route.length;
    toggle.textContent=ui(running?'Arrêter le guidage':'Démarrer le guidage');
    toggle.setAttribute('aria-pressed',running);
    const reach=$('#reach');
    const options=transit.options();
    const result=running?guide(route,index,transit.unavailable()?null:me,reach.checkValidity()?Number(reach.value)*1000/size:0,options):null;
    next=result?.next;
    step.hidden=!next;
    $('#guide-info').hidden=!running;
    const rows=$('#route-list').children;
    for(let i=0;i<rows.length;i++){
      rows[i].classList.toggle('reached',running&&i<result.index);
      rows[i].classList.toggle('target',running&&i===result.index);
      scene.navigation.labels[i]?.label.classList.toggle('target',running&&i===result.index);
    }
    if(!running)return;
    index=result.index;
    const target=next?xyz(next)+' · '+km(result.distance):'';
    const status=transit.unavailable()?ui('Réseau indisponible'):result.waiting?ui('En attente de la position en direct'):result.arrived?ui('Destination atteinte'):
      text('Étape ','Stop ')+(index+1)+' / '+route.length+' · '+km(result.remaining)+text(' à vol d’oiseau',' straight-line')+
      (result.jumps?' · '+result.jumps+text(' saut(s) vers cette étape',' jump(s) to this stop'):text(' · Saut non calculé',' · Jump not calculated'));
    $('#guide-info').textContent=status;
    const link=next&&transitAt([me,next],1,options.links);
    step.textContent=(link?transit.title(link):result.jumps?ui('Prochain saut'):ui('Étape'))+' → '+target;
    summary.textContent='↗ '+(target||status);
    if(result.arrived){
      index=null;arrived=true;
      toggle.textContent=ui('Démarrer le guidage');
      toggle.setAttribute('aria-pressed','false');
      notice(status);
    }
  }
  toggle.onclick=()=>{
    arrived=false;index=index===null?0:null;
    api.drawTrip();
  };
  step.onclick=()=>{if(next)api.goSector(next);};
  source.onchange=update;
  $('#near-find').onclick=()=>{
    const from=$('#near-origin').value;
    const origin=from==='player'?position():from==='selection'?state.selected:null;
    if(from!=='camera'&&(!origin||origin.lastSeen||origin.predicted))return notice(ui('Position indisponible'));
    const center=origin?entityPosition(origin,size):scene.controls.target.toArray();
    const kind=$('#near-type').value;
    if(kind==='gate')return transit.near({x:center[0],y:center[1],z:center[2]});
    const results=nearby(state.entities,center,size,kind);
    if(!results.length)return notice(ui('Aucun résultat'));
    const list=document.createElement('div');
    list.className='near-results';
    for(const {item,meters} of results){
      const row=document.createElement('div');
      function act(action){
        close();
        const current=state.entities.find(e=>e.id===item.id&&!e.lastSeen);
        if(!current)return notice(ui('Position indisponible'));
        action(current);
      }
      const show=button('',()=>act(e=>api.select(e,true)));
      const label=document.createElement('strong'),meta=document.createElement('small');
      label.textContent=name(item);
      meta.textContent=(meters<1000?meters.toFixed(1)+' m':km(meters/size))+' · '+xyz(item);
      show.append(label,meta);
      const add=button('＋',()=>act(api.addStep));
      add.setAttribute('aria-label',ui('Ajouter au trajet')+' · '+name(item));
      row.append(show,add);list.append(row);
    }
    sheet(ui('À proximité')+' · '+$('#near-type').selectedOptions[0].textContent,list);
  };
  return {reset,update,carrier(id){carrierId=id;update();},get running(){return index!==null;}};
}
