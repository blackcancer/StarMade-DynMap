import {entityPosition,category} from '../src/map-view.js';

export function movementTools({scene,config,state,isAdmin,json},focus){
  const node=id=>document.getElementById('track-'+id);
  const panel=node('panel'),open=node('open'),slider=node('time'),label=node('label');
  let ticket=0,subject,points=[],positions=[],expiry;
  function clear(){
    clearTimeout(expiry);
    subject=null;ticket++;points=[];positions=[];
    panel.hidden=true;open.setAttribute('aria-expanded','false');
    label.textContent='';slider.max=slider.value='0';
    scene.navigation.showTrack([],[]);
    scene.drawDirty=true;
  }
  function allowed(){
    return isAdmin()&&state.selected&&['player','ship'].includes(category(state.selected));
  }
  function sync(){
    open.hidden=!allowed();
    if(subject&&(open.hidden||subject!==state.selected.id))clear();
  }
  function select(){
    const i=slider.valueAsNumber,p=points[i];
    const date=new Date(p.at).toLocaleString(document.documentElement.lang);
    label.textContent=(i+1)+' / '+points.length+' · '+date+' · '+p.sector.join(' / ');
    node('cut').hidden=!i||!p.start;
    scene.navigation.showTrack(points,positions,i);
    scene.drawDirty=true;
  }
  async function load(){
    clear();
    if(!allowed())return;
    const token=ticket;
    subject=state.selected.id;
    open.setAttribute('aria-expanded','true');
    panel.hidden=false;node('controls').hidden=true;
    node('empty').hidden=node('error').hidden=true;node('busy').hidden=false;
    try{
      const data=await json('/api/history/'+subject);
      if(token!==ticket||!allowed()||subject!==state.selected.id)return;
      points=data;
      if(!points.length){node('empty').hidden=false;return;}
      positions=points.map(({sector:[x,y,z],local})=>entityPosition({x,y,z,local},config.sectorSize));
      slider.max=String(points.length-1);
      slider.value=slider.max;
      node('controls').hidden=false;
      select();
      expiry=setTimeout(clear,Math.max(0,points[0].at+1800000-Date.now()));
    }catch{
      if(token===ticket)node('error').hidden=false;
    }finally{
      if(token===ticket)node('busy').hidden=true;
    }
  }
  open.onclick=()=>panel.hidden?load():clear();
  node('refresh').onclick=load;
  slider.oninput=select;
  node('focus').onclick=()=>focus(positions[slider.valueAsNumber]);
  document.getElementById('close-detail').addEventListener('click',clear);
  return {sync,clear};
}
