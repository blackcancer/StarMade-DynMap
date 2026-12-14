import {hostileZones,transitAt,planTransit} from '../src/transit.js';
import {factionName} from '../src/map-view.js';
import {ui} from './languages.js';

const $=s=>document.querySelector(s);
const xyz=p=>[p.x,p.y,p.z].join(' / ');
const title=l=>ui(l.type===0?'Porte':l.type===1?'Trou de ver':'Échange commercial');

export function transitTools(api,{sheet,button,close,notice}){
  const {state,scene,route}=api;
  const panel=$('#transit'),use=$('#use-gates'),avoid=$('#avoid-enemies'),ref=$('#reference-faction');
  let network,ticket=0;
  const name=id=>network.names[id]||factionName(id);
  const routes=()=>network&&use.checked?network.links:[];
  const options=()=>({links:routes(),avoid:network&&avoid.checked?hostileZones(state.systems,network.relations,Number(ref.value)):[]});
  function render(){
    const links=$('#show-gates').checked?network?.links:[],trade=$('#show-trade').checked?network?.trade:[];
    scene.navigation.connections(links||[],trade||[]);
    scene.drawDirty=true;
  }
  function changed(){
    render();
    api.drawTrip();
  }
  function reset(){
    ticket++;network=null;
    for(const input of panel.querySelectorAll('input'))input.checked=false;
    panel.hidden=true;$('#near-type option[value=gate]').hidden=true;
    render();
  }
  async function refresh(){
    if(!api.isAdmin()&&api.session.role!=='player')return;
    const run=++ticket;
    try{
      const latest=await api.json('/api/network');
      if(run!==ticket)return;
      const previous=ref.value;
      network=latest;
      const ids=new Set([...state.systems.map(s=>s.faction),...latest.relations.flatMap(r=>[r.a,r.b])].filter(Boolean));
      if(latest.faction)ids.add(latest.faction);
      ref.replaceChildren(...[...ids].sort((a,b)=>name(a).localeCompare(name(b))).map(id=>new Option(name(id),String(id))));
      const selected=ids.has(Number(previous))?Number(previous):latest.faction;
      if(selected)ref.value=String(selected);
      if(!ref.value)avoid.checked=false;
      if(!latest.relations.length)avoid.checked=false;
      avoid.disabled=!ref.value||!latest.relations.length;
      $('#trade-options').hidden=!api.isAdmin();
      $('#gate-count').textContent=String(latest.links.length);
      $('#trade-count').textContent=String(latest.trade.length);
      $('#relation-count').textContent=String(latest.relations.length);
      panel.hidden=false;$('#near-type option[value=gate]').hidden=false;
      changed();
    }catch{
      if(run!==ticket)return;
      network=null;render();
      if(use.checked||avoid.checked)notice(ui('Réseau indisponible'));
    }
  }
  function list(links,origin=scene.controls.target){
    if(!links?.length)return notice(ui('Aucun résultat'));

    const distance=l=>Math.hypot(l.from.x-origin.x,l.from.y-origin.y,l.from.z-origin.z);
    const box=document.createElement('div');
    box.className='near-results';
    for(const link of links.slice().sort((a,b)=>distance(a)-distance(b)).slice(0,100)){
      const row=document.createElement('div');
      const main=button(title(link)+' · '+xyz(link.from)+' → '+xyz(link.to),()=>{
        close();api.fitPoints([link.from,link.to],0);
      });
      const add=button('＋',()=>{
        if(route.length>62)return notice(ui('64 étapes maximum'));
        close();api.addStep(link.from);api.addStep(link.to);
      });
      add.setAttribute('aria-label',ui('Ajouter au trajet'));
      row.append(main,add);box.append(row);
    }
    sheet(ui('Liaisons les plus proches'),box);
  }
  $('#gate-list').onclick=()=>list(network?.links);
  $('#trade-list').onclick=()=>list(network?.trade);
  $('#diplomacy').onclick=()=>{
    if(!network?.relations.length)return notice(ui('Aucun résultat'));
    const box=document.createElement('div');
    box.className='relations';
    for(const {a,b,code} of network.relations){
      const row=document.createElement('p');
      row.dataset.user='';row.dataset.code=code;
      row.textContent=name(a)+' ↔ '+name(b)+' · '+ui(['Neutre','En guerre','Alliés'][code]??'Inconnu');
      box.append(row);
    }
    sheet(ui('Diplomatie'),box);
  };
  panel.onchange=changed;
  function warning(i){
    const link=transitAt(route,i,routes());
    const row=$('#route-list').children[i];
    if(row){
      const meta=row.querySelector('small');
      if(!meta.dataset.distance)meta.dataset.distance=meta.textContent;
      meta.textContent=link?title(link):meta.dataset.distance;
      row.classList.toggle('gate',!!link);
    }
    return !!link;
  }
  return {reset,refresh,render,warning,options,title,near:origin=>list(network?.links,origin),
    unavailable:()=>!network&&(use.checked||avoid.checked),
    plan:range=>planTransit(route,range,options())};
}
