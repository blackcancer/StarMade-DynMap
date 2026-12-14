import {mergePins} from '../src/pins.js';
import {ui} from './languages.js';

const $=s=>document.querySelector(s);
const signature=items=>JSON.stringify(items);
const label=p=>p?[p.label,p.folder,p.note,p.color].filter(Boolean).join(' · ')||'★':ui('Supprimé');

export function bookmarkSync(api,{save,settings}){
  const area=$('#pin-cloud'),toggle=$('#pin-sync'),status=$('#pin-status'),conflict=$('#pin-conflict');
  const scope=api.session.sync;
  let generation=0,timer,pending=false,seen,choice,conflictKey;
  function show(message){status.textContent=ui(message);}
  function schedule(ms){
    clearTimeout(timer);
    if(toggle.checked)timer=setTimeout(sync,ms);
  }
  function changed(){
    const latest=signature(api.bookmarks());
    if(seen===latest)return;
    seen=latest;
    conflict.hidden=true;
    choice=null;
    if(toggle.checked){show('Modifications en attente');schedule(400);}
  }
  function reset(){
    generation++;
    pending=false;choice=null;
    clearTimeout(timer);
    const prefs=settings();
    area.hidden=!scope;
    toggle.checked=!!scope&&prefs.pinSync===scope;
    conflict.hidden=true;
    seen=signature(api.bookmarks());
    show(toggle.checked?'Connexion en cours…':'Sur cet appareil');
    schedule(0);
  }
  async function request(payload){
    const headers={'X-DynMap-Profile':scope};
    if(payload)headers['Content-Type']='application/json';
    const response=await fetch('./api/bookmarks',{method:payload?'POST':'GET',headers,
      body:payload&&JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok&&response.status!==409)throw Error();
    return {data:await response.json(),retry:response.status===409};
  }
  async function sync(){
    if(!toggle.checked||pending)return;
    if(document.hidden||$('#sheet').open){schedule(2000);return;}
    const run=generation;
    pending=true;
    let delay=15000;
    try{
      const {data:remote}=await request();
      if(run!==generation)return;
      const prefs=settings();
      const base=prefs.pinBase?.scope===scope?prefs.pinBase.items:[];
      const local=api.bookmarks();
      const key=signature([remote.revision,local]);
      const {items,conflicts}=mergePins(base,local,remote.items,conflictKey===key&&choice?'remote':'local');
      if(conflicts.length&&!(conflictKey===key&&choice!==null)){
        const list=$('#pin-conflicts');
        list.replaceChildren();
        for(const {local,remote} of conflicts){
          const p=local||remote,node=document.createElement('p');
          node.dataset.user='';
          node.textContent=[p.x,p.y,p.z].join(' / ')+'\n'+ui('Cet appareil')+' · '+label(local)+'\n'+ui('Serveur')+' · '+label(remote);
          list.append(node);
        }
        conflictKey=key;choice=null;conflict.hidden=false;
        show('Modifications simultanées');
        return;
      }
      conflict.hidden=true;
      if(items.length>512){show('Limite de 512 favoris dépassée');return;}
      if($('#sheet').open){delay=1000;return;}
      const before=signature(local);
      let saved=remote;
      if(signature(items)!==signature(remote.items)){
        const result=await request({revision:remote.revision,items});
        if(run!==generation)return;
        if(result.retry){delay=200;return;}
        saved=result.data;
      }
      choice=null;
      // Preserve edits made during the POST and rebase against the exact
      // acknowledged snapshot, even if a different device writes next.
      const current=api.bookmarks();
      const merged=before===signature(current)?saved.items:mergePins(JSON.parse(before),current,saved.items).items;
      if($('#sheet').open){delay=1000;return;}
      prefs.pinBase={scope,items:saved.items};
      if(signature(current)!==signature(merged)){
        seen=signature(merged);
        api.replaceBookmarks(structuredClone(merged));
        api.drawTrip();
      }
      if(!save()){show('Stockage local indisponible');return;}
      if(signature(merged)!==signature(saved.items)){delay=200;return;}
      show('Synchronisé');
    }catch{
      if(run===generation)show('Hors ligne · nouvelle tentative automatique');
    }finally{
      if(run===generation){pending=false;schedule(delay);}
    }
  }
  toggle.onchange=()=>{
    settings().pinSync=toggle.checked?scope:null;
    save();reset();
  };
  $('#pin-refresh').onclick=()=>schedule(0);
  $('#pin-local').onclick=()=>{choice=false;schedule(0);};
  $('#pin-remote').onclick=()=>{choice=true;schedule(0);};
  window.addEventListener('online',()=>schedule(0));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(0);});
  return {reset,changed};
}
